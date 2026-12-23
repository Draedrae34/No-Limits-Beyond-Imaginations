/**
 * NLBL Shop Loader
 * Primary source: /api/printify (Printify admin list, via /api/shop printifyAdmin)
 * Fallback source: /shop-products.json
 *
 * Fixes (fix/nlbl-store):
 * - Renders into #shop-grid (the id shop.html actually uses).
 * - renderCategoryOptions() was called by init() but never defined, so the
 *   shop never rendered at all. It now builds the category filter pills.
 * - A dead Printify mockup hides its card instead of cascading to the
 *   (previously non-existent) placeholder image.
 * - Quick View opens the product modal with a real size/variant selector;
 *   the chosen variant_id flows through to PayPal and to order logging.
 * - Search normalizes hyphens/spaces and also matches tags, so "All Over"
 *   finds all-over-print products.
 * - PayPal orders request the buyer's shipping address (GET_FROM_FILE) so
 *   Printify fulfillment has an address to ship to.
 */

// A product image that cannot load (e.g. a Printify mockup that went
// dead) falls back to the branded placeholder so the card never renders
// as a blank dark tile. Only if the placeholder itself fails is the card
// removed (a genuinely dead product).
function handleProductImageError(img) {
  if (!img) return;
  if (!img.dataset.fallbackTried) {
    img.dataset.fallbackTried = "true";
    img.src = "/placeholder-product.png";
    return;
  }
  img.onerror = null;
  const card = img.closest('.product-card');
  if (card) {
    card.remove();
    if (window.shopLoader && typeof window.shopLoader.updateProductCount === 'function') {
      const remaining = document.querySelectorAll('.product-card').length;
      window.shopLoader.updateProductCount(remaining);
    }
  }
}

class NLBLShopLoader {
  constructor() {
    this.products = [];
    this.cart = [];
    this.currentFilter = "all";
    this.currentPaypalProduct = null;
    this.selectedVariant = null;
    this.modalProduct = null;
    // Fired once after a PayPal order is verified + logged (cart checkout
    // chains one line per PayPal transaction through this).
    this.onOrderComplete = null;
    // Last PayPal order that completed successfully — the thank-you page
    // reads this (via the URL) to show the order number and product.
    this.lastCompletedOrder = null;
    this.cartCheckoutQueue = [];
    // Deep-link / social-traffic params: ?sort=price-asc&maxPrice=30&product=<id>
    const params = new URLSearchParams(window.location.search);
    this.sortMode = params.get("sort") || "featured";
    this.maxPrice = Number(params.get("maxPrice")) || null;
    this.deepLinkProductId = params.get("product") || null;
    this.visibleLimit = 48; this.renderedCount = 0;

    this.init();
  }

  async init() {
    // The live Printify catalog fetch can take several seconds — show a
    // loading state immediately so the grid never sits blank. Products
    // render incrementally as each page arrives (loadProducts appends a
    // page at a time), so the shop is usable long before all 353 load.
    const grid = this.getGridContainer();
    if (grid) grid.innerHTML = '<p class="shop-loading">Loading the vault…</p>';
    // Attach the delegated card-click listener before any card exists, so
    // the first incrementally appended page is clickable immediately.
    this.attachCardListeners();
    // Wire the controls (cart, Memorial Mode, scroll buttons, search)
    // BEFORE products finish loading — they must work while the vault
    // is still loading, not only after all 353 products arrive.
    this.setupEventListeners();
    // Restore the saved cart (localStorage) so items survive navigation
    // and reloads, then reflect it in the badge and the drawer.
    this.restoreCart();
    this.updateCartCount();
    this.renderCart();
    // Re-restore whenever the page is shown again (including a back/forward
    // cache restore, where DOMContentLoaded does not re-fire) and after the
    // product load finishes, so the badge can never be left at 0 by a race
    // between the restore and the async product fetch.
    window.addEventListener("pageshow", () => {
      this.restoreCart();
      this.updateCartCount();
      this.renderCart();
    });
    await this.loadProducts();
    this.restoreCart();
    this.updateCartCount();
    this.renderCart();
    this.renderCategoryOptions();
    if (this.sortMode !== "featured" || this.maxPrice) this.renderProducts(this.currentFilter);
    if (this.deepLinkProductId) {
      const target = this.products.find((p) => String(p.id) === String(this.deepLinkProductId));
      if (target) this.openProductModal(target);
    }
  }

  getGridContainer() {
    return (
      document.querySelector("#shop-grid") ||
      document.querySelector(".products-grid") ||
      document.querySelector("#products-container")
    );
  }

  // Loads the catalog page by page from /api/shop (50 products a page)
  // and renders each page as it arrives, so the shop is usable after the
  // first page (~a few seconds) instead of waiting for all 353 products
  // (~20-30s). The cart, Memorial Mode and scroll buttons are wired in
  // init() before loading starts, and the loading line shows a live count.
  async loadProducts() {
    const loaded = await this.loadProductsIncremental();
    if (loaded) return this.products;

    // Fallback to static JSON (only when the API gave us nothing at all).
    try {
      const response = await fetch("/shop-products.json");
      if (!response.ok) {
        throw new Error("Failed to load static products");
      }

      const feed = await response.json();
      const products = Array.isArray(feed) ? feed : (feed.products || []);
      this.products = products
        .map((product) => this.normalizeProduct(product))
        .filter((product) => product.active);
      this.renderProducts(this.currentFilter);
      return this.products;
    } catch (error) {
      console.error("Unable to load products:", error);
      this.products = [];
      this.showError("Failed to load products. Please refresh the page.");
      const grid = this.getGridContainer();
      if (grid) grid.innerHTML = '<p class="no-products">Failed to load products. Please refresh the page.</p>';
      return [];
    }
  }

  // Fetches /api/shop one page at a time and appends each page to the
  // grid as it arrives. Returns true when at least one product loaded
  // (even if a later page fails — keep what we have), false when nothing
  // loaded at all (caller falls back to the static JSON).
  async loadProductsIncremental() {
    this.products = [];
    const seenTitles = new Set();
    let page = 1;
    const limit = 50;
    try {
      while (true) {
        // Fetch 4 pages in parallel (CDN-cached server-side), append in order.
        const batchPages = [page, page + 1, page + 2, page + 3];
        const batch = await Promise.all(batchPages.map(async (p) => {
          try {
            const r = await fetch(`/api/shop?action=list&page=${p}&limit=${limit}`);
            if (!r.ok) return null;
            const d = await r.json();
            return Array.isArray(d.products) ? d : null;
          } catch (e) { return null; }
        }));
        let stop = false;
        for (const apiData of batch) {
        if (!apiData) { stop = true; break; }
        const items = apiData.products.map((product) => this.normalizeProduct(product));
        // Dedupe by normalized title across pages (same rule the server
        // uses for the full catalog), so a duplicate never shows twice.
        const fresh = items.filter((product) => {
          const key = String(product.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
          if (!key || seenTitles.has(key)) return false;
          seenTitles.add(key);
          return true;
        });
        this.products.push(...fresh);
        this.appendProducts(fresh);
        this.renderCategoryOptions();
        this.updateLoadingProgress();
        if (!apiData.hasMore) { stop = true; break; }
        }
        if (stop) break;
        page += 4;
        if (page > 50) break; // safety cap
      }
    } catch (apiError) {
      console.warn("Shop API load failed:", apiError);
    }
    // NOTE (Dec 18 QA): the static shop-products.json merge was removed.
    // Its 15 legacy placeholder entries (ids 1-15) are not real Printify
    // products; merging them inflated the shop count to 699 vs the true
    // 684 and added duplicate category chips (Hoodies/Hats/T-Shirts...).
    // The Printify catalog API is the single source of truth.
    this.finishLoadingProgress();
    return this.products.length > 0;
  }


  // Appends one page of newly loaded products to the grid, respecting the
  // active category filter and search query so a filtered view stays
  // filtered as more products arrive.
  appendProducts(newProducts) {
    const container = this.getGridContainer();
    if (!container) return;
    // First page: drop the "Loading the vault…" placeholder.
    const loadingEl = container.querySelector(".shop-loading");
    if (loadingEl) loadingEl.remove();
    const visible = newProducts.filter((p) => this.matchesCurrentView(p));
    const room = Math.max(0, this.visibleLimit - this.renderedCount);
    const slice = visible.slice(0, room);
    if (slice.length) container.insertAdjacentHTML("beforeend", slice.map((p) => this.createProductCard(p)).join(""));
    this.renderedCount = document.querySelectorAll(".product-card").length;
    this.updateLoadMore();
  }

  // Honest loading state: shows how many products are on the page so far.
  updateLoadingProgress() {
    const countEl = document.getElementById("product-count");
    if (!countEl) return;
    countEl.style.display = "block";
    countEl.innerHTML = `Loading the vault… <span>${this.products.length}</span>&nbsp;products so far`;
  }

  finishLoadingProgress() {
    const grid = this.getGridContainer();
    if (!grid) return;
    if (!this.products.length) {
      grid.innerHTML = '<p class="no-products">No products found.</p>';
      return;
    }
    this.renderedCount = document.querySelectorAll(".product-card").length;
    this.updateLoadMore();
  }

  updateLoadMore() {
    const total = this.products.filter((p) => this.matchesCurrentView(p)).length;
    this.updateProductCount(Math.min(this.renderedCount, total), total);
    let btn = document.getElementById("load-more-btn");
    if (!btn) {
      btn = document.createElement("button");
      btn.id = "load-more-btn"; btn.type = "button"; btn.className = "btn-primary";
      btn.style.cssText = "display:block;margin:1.5rem auto;min-height:48px;padding:.8rem 2rem;";
      btn.addEventListener("click", () => { this.visibleLimit += 48; this.renderProducts(this.currentFilter, true); });
      const grid = this.getGridContainer(); if (grid) grid.after(btn);
      if ("IntersectionObserver" in window) {
        new IntersectionObserver((es) => { if (es[0].isIntersecting && btn.style.display !== "none") btn.click(); }, { rootMargin: "600px" }).observe(btn);
      }
    }
    btn.style.display = this.renderedCount < total ? "block" : "none";
    btn.textContent = `Load more (${total - this.renderedCount} remaining)`;
  }

  // Whether a product belongs in the current view: the active category
  // filter AND the search query (if any) must both match. Used by the
  // search and by incremental appends so the two stay consistent.
  // queryOverride lets the search pass the just-typed text instead of
  // re-reading the input (identical in practice, safer when called
  // programmatically).
  matchesCurrentView(product, queryOverride) {
    if (this.currentFilter && this.currentFilter !== "all") {
      if ((product.category || "").toLowerCase() !== this.currentFilter.toLowerCase()) return false;
    }
    if (this.maxPrice && Number(product.price) > this.maxPrice) return false;
    const searchInput = document.getElementById("product-search");
    const query = this.normalizeSearchText(
      queryOverride !== undefined ? queryOverride : (searchInput ? searchInput.value : "")
    );
    if (!query) return true;
    const haystack = this.normalizeSearchText([
      product.name,
      product.description,
      product.category,
      ...(product.tags || []),
    ].join(" "));
    return haystack.includes(query);
  }

  normalizeProduct(product) {
    // Printify prices are in cents; the static fallback stores dollars.
    const enabledVariants = (product.variants || [])
      .filter((v) => v.is_enabled !== false)
      .map((v) => ({
        id: String(v.id),
        title: v.title || "One size",
        price: Number(v.price) / 100,
      }));
    const firstVariant = enabledVariants[0] || null;

    return {
      id: String(product.id || ""),
      // First enabled variant (used when a product has no variant choice).
      variant_id: product.variant_id || firstVariant?.id || "",
      variants: enabledVariants,
      name: product.name || product.title || "Unnamed Product",
      description: product.description || "No description available.",
      price: Number(product.price || firstVariant?.price || 0),
      // True when variant prices differ: card shows "from $X" (min price).
      priceVaries: product.priceVaries === true ||
        (enabledVariants.length > 1 &&
          Math.max(...enabledVariants.map((v) => v.price)) >
            Math.min(...enabledVariants.map((v) => v.price))),
      image_url: product.image_url || product.image || product.images?.[0]?.src || product.images?.[0] || "/placeholder-product.png",
      category: ({
        hoodies: "hoodie", hats: "hat", "t-shirts": "tee", tshirts: "tee",
        stickers: "sticker", "phone cases": "phone-case", joggers: "jogger",
        posters: "wall-art", tumblers: "mug", backpacks: "bag",
      })[String(product.category || "General").toLowerCase()] || product.category || "General",
      tags: (Array.isArray(product.tags) ? product.tags : []).filter(t => !/catalog upgrade|proof|internal|draft|nlblitmw/i.test(String(t))),
      active: product.active !== false
    };
  }

  // Builds the category filter pills from the loaded catalog. Previously
  // called by init() but never defined, which threw and stopped the shop
  // from rendering anything at all.
  renderCategoryOptions() {
    const container = document.getElementById("category-filters");
    if (!container) return;
    const categories = ["all", ...new Set(this.products.map((p) => (p.category || "General").toLowerCase()))];
    container.innerHTML = "";
    categories.forEach((cat) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "filter-pill" + (cat === this.currentFilter ? " active" : "");
      pill.dataset.category = cat;
      pill.textContent = cat === "all" ? "All" : cat.charAt(0).toUpperCase() + cat.slice(1);
      pill.addEventListener("click", () => {
        this.currentFilter = cat;
        container.querySelectorAll(".filter-pill").forEach((el) => el.classList.remove("active"));
        pill.classList.add("active");
        this.renderProducts(cat);
      });
      container.appendChild(pill);
    });
  }

  updateProductCount(count, total) {
    const countEl = document.getElementById("product-count");
    if (!countEl) return;
    countEl.style.display = "block";
    countEl.innerHTML = total && total !== count
      ? `Showing <span>${count}</span> of <span>${total}</span> products`
      : `Showing <span>${count}</span> product${count === 1 ? "" : "s"}`;
  }

  createProductCard(product) {
    const imageUrl = this.getImageUrl(product.image_url);
    const priceDisplay = (product.priceVaries ? "from " : "") + this.formatPrice(product.price);
    const tagsHtml = ""; // tags hidden: internal/proof tags must not show

     return `
       <div class="product-card quantum-card fade-in" data-product-id="${product.id}">
         <div class="product-image-wrap">
           <img src="${imageUrl}" alt="${this.escapeHtml(product.name)}" loading="lazy" decoding="async" onload="this.classList.add('loaded')" onerror="handleProductImageError(this)">
           <div class="product-overlay">
             <button class="quick-view" data-id="${product.id}">Quick View</button>
           </div>
         </div>

         <div class="product-info">
           ${tagsHtml}
           <h3 class="product-title">${this.escapeHtml(product.name)}</h3>
           <p class="product-category">${this.escapeHtml(product.category)}</p>
           <p class="product-description">${this.cardDescription(product.description)}</p>
           <div class="product-price">${priceDisplay}</div>
           <div class="product-actions">
             <button class="paypal-buy-now-btn" data-id="${product.id}">PayPal</button>
           </div>
         </div>
       </div>
    `;
   }

  sortedProducts(list) {
    const arr = [...list];
    if (this.sortMode === "price-asc") arr.sort((a, b) => Number(a.price) - Number(b.price));
    else if (this.sortMode === "price-desc") arr.sort((a, b) => Number(b.price) - Number(a.price));
    else if (this.sortMode === "name") arr.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return arr;
  }

  renderProducts(filter = "all", keepLimit = false) {
    if (!keepLimit) this.visibleLimit = 48;
    const container = this.getGridContainer();
    if (!container) return;

    const filtered = this.sortedProducts(this.products.filter(p => this.matchesCurrentView(p)));

    container.innerHTML = filtered.length
      ? filtered.slice(0, this.visibleLimit).map(p => this.createProductCard(p)).join("")
      : '<p class="no-products">No products found in this category.</p>';
    this.renderedCount = document.querySelectorAll(".product-card").length;
    this.attachCardListeners();
    this.updateLoadMore();
  }

  getImageUrl(imagePath) {
    if (!imagePath) return "/placeholder-product.png";
    if (imagePath.startsWith("http")) return imagePath;
    if (imagePath.startsWith("/")) return imagePath;
    return `/${imagePath}`;
  }

  formatPrice(price) {
    const value = Number(price);
    if (!Number.isFinite(value)) return "$0.00";
    return `$${value.toFixed(2)}`;
  }

  escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Printify descriptions sometimes contain raw "<br/>" tags. Escaping
  // everything shows them as visible text; rendering them raw would allow
  // arbitrary HTML. So escape first, then let only <br> line breaks back
  // through as real line breaks.
  // Printify descriptions contain raw HTML (<p>, <strong>, <br/>...).
  // Strip every tag to plain text (decoding entities) so cards and the
  // modal never show markup; line breaks survive as <br> in the modal.
  plainDescription(text) {
    const el = document.createElement("textarea");
    el.innerHTML = String(text || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]*>/g, "");
    return el.value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  formatDescription(text) {
    return this.escapeHtml(this.plainDescription(text)).replace(/\n/g, "<br>");
  }

  // Card blurb: plain text cut at a word boundary, never mid-word/mid-tag.
  cardDescription(text) {
    const plain = this.plainDescription(text).replace(/\s+/g, " ");
    if (plain.length <= 140) return this.escapeHtml(plain);
    const cut = plain.slice(0, 140);
    return this.escapeHtml(cut.slice(0, cut.lastIndexOf(" ")).trimEnd()) + "…";
  }

  // "All Over" must match "All-over print" / "AOP": normalize hyphens and
  // underscores to spaces, collapse whitespace, and treat "AOP" as an alias
  // for "all over print" so either spelling finds the same products.
  normalizeSearchText(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[-_]+/g, " ")
      .replace(/\baop\b/g, "all over print")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Card clicks use event delegation on the grid container (attached
  // once), so cards appended later by incremental loading work too and
  // re-rendering never stacks duplicate listeners on the same card.
  attachCardListeners() {
    const container = this.getGridContainer();
    if (!container || container.dataset.listenersAttached) return;
    container.dataset.listenersAttached = "true";
    container.addEventListener("click", (event) => {
      const payBtn = event.target.closest(".paypal-buy-now-btn");
      if (payBtn) {
        event.preventDefault();
        this.initiatePaypalCheckout(payBtn.dataset.id);
        return;
      }
      const qvBtn = event.target.closest(".quick-view");
      if (qvBtn) {
        event.preventDefault();
        this.showQuickView(qvBtn.dataset.id);
        return;
      }
      const card = event.target.closest(".product-card");
      if (card) {
        this.showQuickView(card.dataset.productId);
      }
    });
  }

  searchProducts(query) {
    // Search respects the active category filter — a search with "Mug"
    // highlighted must not return hoodies. matchesCurrentView applies
    // both the filter and the query; an empty query just shows the
    // filtered category.
    const filtered = this.sortedProducts(this.products.filter((product) => this.matchesCurrentView(product, query)));

    const container = this.getGridContainer();
    if (!container) return;

    container.innerHTML =
      filtered.length > 0
        ? filtered.map((product) => this.createProductCard(product)).join("")
        : '<p class="no-products">No products match your search.</p>';
    this.attachCardListeners();
    this.updateProductCount(filtered.length);
  }

  setupEventListeners() {
    const categorySelect = document.getElementById("category-select");
    if (categorySelect) {
      categorySelect.addEventListener("change", (event) => {
        this.currentFilter = event.target.value || "all";
        this.renderProducts(this.currentFilter);
      });
    }

    const searchInput = document.getElementById("product-search");
    if (searchInput) {
      searchInput.addEventListener("input", (event) => {
        this.searchProducts(event.target.value);
      });
    }

    const sortSelect = document.getElementById("sort-select");
    if (sortSelect) {
      sortSelect.value = this.sortMode;
      sortSelect.addEventListener("change", (event) => {
        this.sortMode = event.target.value || "featured";
        this.renderProducts(this.currentFilter);
      });
    }
    const under30Btn = document.getElementById("under30-toggle");
    if (under30Btn) {
      const syncUnder30 = () => under30Btn.classList.toggle("active", !!this.maxPrice);
      syncUnder30();
      under30Btn.addEventListener("click", () => {
        this.maxPrice = this.maxPrice ? null : 30;
        if (this.maxPrice) { this.sortMode = "price-asc"; if (sortSelect) sortSelect.value = "price-asc"; }
        syncUnder30();
        this.renderProducts(this.currentFilter);
      });
    }

    // Discount code inputs (cart drawer + checkout panel share state).
    document.querySelectorAll(".discount-apply").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wrap = btn.closest(".discount-box");
        const input = wrap ? wrap.querySelector(".discount-input") : null;
        const msg = wrap ? wrap.querySelector(".discount-msg") : null;
        const ok = this.setDiscountCode(input ? input.value : "");
        if (msg) msg.textContent = ok
          ? "FOUNDING10 applied — 10% off at checkout. 🎉"
          : "That code isn't valid. Try FOUNDING10 for 10% off your first order.";
        if (ok && this.currentPaypalProduct) this.renderPaypalButton();
      });
    });
    document.querySelectorAll(".discount-input").forEach((input) => {
      if (this.getDiscountCode()) input.value = this.getDiscountCode();
    });

    // Memorial Mode toggle (previously wired by the orphaned shop.js).
    const memorialToggle = document.getElementById("memorial-mode-toggle");
    const memorialLabel = document.getElementById("memorial-mode-label");
    if (memorialToggle) {
      memorialToggle.addEventListener("click", () => {
        const isOn = document.body.classList.toggle("memorial-mode");
        if (memorialLabel) memorialLabel.textContent = isOn ? "On" : "Off";
      });
    }

    // "Enter the Cosmic Vault" and other scroll buttons.
    document.querySelectorAll("[data-scroll-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.querySelector(btn.getAttribute("data-scroll-target"));
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    // Product modal close wiring.
    const modal = document.getElementById("product-modal");
    const modalClose = document.getElementById("modal-close-btn");
    if (modalClose) modalClose.addEventListener("click", () => this.closeProductModal());
    if (modal) {
      modal.addEventListener("click", (event) => {
        if (event.target === modal) this.closeProductModal();
      });
    }
    const modalCheckout = document.getElementById("modal-add-to-cart");
    if (modalCheckout) {
      modalCheckout.addEventListener("click", () => {
        if (!this.modalProduct) return;
        // Capture the product + variant BEFORE closing the modal:
        // closeProductModal() nulls both fields, so reading them after
        // the close passed (null, null) to checkout and the PayPal panel
        // opened empty (renderPaypalButton bails on a null product).
        const product = this.modalProduct;
        const variant = this.selectedVariant;
        this.closeProductModal();
        this.startPaypalCheckout(product, variant);
      });
    }

    const modalAddToBag = document.getElementById("modal-add-to-bag");
    if (modalAddToBag) {
      modalAddToBag.addEventListener("click", () => {
        if (!this.modalProduct) return;
        this.addToCart(this.modalProduct, this.selectedVariant);
      });
    }

    // Floating cart opens the cart drawer (it previously just scrolled to
    // the grid, which looked dead when already at the grid).
    const floatingCart = document.getElementById("floating-cart");
    if (floatingCart) {
      floatingCart.addEventListener("click", () => this.openCart());
    }

    // Cart drawer wiring.
    const cartClose = document.getElementById("cart-close-btn");
    if (cartClose) cartClose.addEventListener("click", () => this.closeCart());
    const cartBackdrop = document.getElementById("cart-backdrop");
    if (cartBackdrop) cartBackdrop.addEventListener("click", () => this.closeCart());
    const cartCheckout = document.getElementById("cart-checkout-btn");
    if (cartCheckout) cartCheckout.addEventListener("click", () => this.checkoutCart());
  }

  // --- Product modal + variant selection ---

  getEnabledVariants(product) {
    return Array.isArray(product.variants) ? product.variants : [];
  }

  getCheckoutPrice(product, variant) {
    if (variant) return Number(variant.price) || 0;
    return Number(product.price) || 0;
  }

  // FOUNDING10 — Founding 100 first-order code, 10% off. The server
  // re-verifies the discounted amount against Printify's variant price.
  getDiscountCode() {
    // Only FOUNDING10 is ever valid. A stale/invalid code persisted in
    // localStorage used to be sent to the server after capture and reject
    // a paid order — clear anything else on sight.
    try {
      const saved = (localStorage.getItem("nlbl-discount") || "").trim().toUpperCase();
      if (saved === "FOUNDING10") return saved;
      if (saved) localStorage.removeItem("nlbl-discount");
      return "";
    } catch (e) { return ""; }
  }
  discountRate() { return this.getDiscountCode() === "FOUNDING10" ? 0.10 : 0; }
  applyDiscount(amount) {
    // Integer-cents math, matching the server (Math.round(cents * 0.9)).
    // Float dollars*0.9 could land 1c off the server's expected amount.
    const cents = Math.round(Number(amount) * 100);
    return Math.round(cents * (1 - this.discountRate())) / 100;
  }
  setDiscountCode(code) {
    const clean = String(code || "").trim().toUpperCase();
    try {
      // Persist only the one valid code; never store invalid codes.
      if (clean === "FOUNDING10") localStorage.setItem("nlbl-discount", clean);
      else localStorage.removeItem("nlbl-discount");
    } catch (e) {}
    this.renderCart();
    return clean === "FOUNDING10";
  }

  openProductModal(product) {
    const modal = document.getElementById("product-modal");
    if (!modal) return;
    const imageEl = document.getElementById("modal-image");
    const titleEl = document.getElementById("modal-title");
    const descEl = document.getElementById("modal-description");
    const tagsEl = document.getElementById("modal-tags");
    const priceEl = document.getElementById("modal-price");
    const variantsEl = document.getElementById("modal-variants");
    if (!imageEl || !titleEl || !descEl || !priceEl) return;
    if (window.NLBLTrack) window.NLBLTrack("product_view", { product_id: product.id, product_title: product.name || product.title, price: Number(product.displayPrice || product.price) || null });

    this.modalProduct = product;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("product", product.id);
      window.history.replaceState(null, "", url);
    } catch (e) {}
    const variants = this.getEnabledVariants(product);
    // Default to the CHEAPEST enabled variant so the modal price matches
    // the card's "from $X" (first variant is often the largest size).
    this.selectedVariant = variants.length
      ? variants.reduce((a, b) => (Number(b.price) < Number(a.price) ? b : a), variants[0])
      : null;

    const wrapEl = imageEl.closest(".modal-image-wrap");
    const imageUrl = this.getImageUrl(product.image_url);
    imageEl.alt = product.name;
    // Show a loading state while the mockup arrives: before this fix the
    // wrap was a dark void indistinguishable from a missing image, so a
    // slow mockup looked like no image at all (Aurora Bear King Kids
    // Hoodie, Batch 4 check 2026-12-06).
    if (wrapEl) wrapEl.classList.add("is-loading");
    imageEl.dataset.retried = "";
    imageEl.onload = () => { if (wrapEl) wrapEl.classList.remove("is-loading"); };
    // A mockup can still be rendering in the minutes after a product
    // syncs, so a single failed load retries once (cache-busted) before
    // falling back to the branded placeholder instead of hiding.
    imageEl.onerror = () => {
      if (!imageEl.dataset.retried) {
        imageEl.dataset.retried = "1";
        const sep = imageUrl.includes("?") ? "&" : "?";
        // Only retry if this product is still the open one — the buyer may
        // have opened another product (or closed the modal) meanwhile.
        const openProduct = this.modalProduct;
        setTimeout(() => {
          if (this.modalProduct === openProduct && imageEl.dataset.retried === "1") {
            imageEl.src = `${imageUrl}${sep}retry=1`;
          }
        }, 1500);
        return;
      }
      imageEl.onerror = null;
      imageEl.onload = null;
      if (wrapEl) wrapEl.classList.remove("is-loading");
      imageEl.src = "/placeholder-product.png";
    };
    imageEl.src = imageUrl;
    titleEl.textContent = product.name;
    descEl.innerHTML = this.formatDescription(product.description || "");
    if (priceEl) priceEl.textContent = this.formatPrice(this.getCheckoutPrice(product, this.selectedVariant));
    if (tagsEl) {
      tagsEl.innerHTML = (product.tags || [])
        .map((tag) => `<span class="modal-tag-chip">${this.escapeHtml(tag)}</span>`)
        .join("");
    }

    if (variantsEl) {
      if (variants.length > 1) {
        variantsEl.innerHTML =
          `<p class="modal-variant-label">Choose a size / variant:</p>` +
          variants
            .map(
              (v, i) =>
                `<button type="button" class="variant-option${this.selectedVariant && String(v.id) === String(this.selectedVariant.id) ? " selected" : ""}" data-variant-id="${this.escapeHtml(v.id)}">${this.escapeHtml(v.title)} — ${this.formatPrice(v.price)}</button>`
            )
            .join("");
        variantsEl.querySelectorAll(".variant-option").forEach((btn) => {
          btn.addEventListener("click", () => {
            variantsEl.querySelectorAll(".variant-option").forEach((el) => el.classList.remove("selected"));
            btn.classList.add("selected");
            this.selectedVariant = variants.find((v) => String(v.id) === btn.dataset.variantId) || null;
            if (priceEl) priceEl.textContent = this.formatPrice(this.getCheckoutPrice(product, this.selectedVariant));
          });
        });
      } else {
        variantsEl.innerHTML = variants.length
          ? `<p class="modal-variant-label">Size / variant: ${this.escapeHtml(variants[0].title)}</p>`
          : "";
      }
    }

    modal.classList.remove("hidden");
    const content = modal.querySelector(".modal-content");
    if (content) content.scrollTop = 0;
    modal.scrollTop = 0;
    document.body.style.overflow = "hidden";
  }

  closeProductModal() {
    const modal = document.getElementById("product-modal");
    if (modal) modal.classList.add("hidden");
    document.body.style.overflow = "";
    this.modalProduct = null;
    this.selectedVariant = null;
  }

  showQuickView(productId) {
    const product = this.products.find((item) => String(item.id) === String(productId));
    if (!product) return;
    this.openProductModal(product);
  }

  // --- PayPal checkout ---

  // Animates the floating-cart button; the counter itself always reflects
  // the real number of lines in the cart (see updateCartCount).
  pulseCart() {
    const btn = document.getElementById("floating-cart");
    if (!btn) return;
    btn.classList.remove("cart-pulse");
    void btn.offsetWidth;
    btn.classList.add("cart-pulse");
  }

  // --- Cart persistence (localStorage) ---
  // The cart used to live only in memory, so navigating away from the
  // shop wiped it. Persist it so it survives navigation and reloads.
  saveCart() {
    try {
      localStorage.setItem("nlbl-cart", JSON.stringify(this.cart));
    } catch (e) {
      console.warn("Could not save cart:", e);
    }
  }

  restoreCart() {
    try {
      const raw = localStorage.getItem("nlbl-cart");
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved)) return;
      // Keep only well-formed lines; drop anything malformed rather than
      // crashing the shop.
      this.cart = saved.filter((line) => line && typeof line === "object"
        && typeof line.productId === "string" && typeof line.name === "string"
        && Number.isFinite(Number(line.price)));
    } catch (e) {
      console.warn("Could not restore cart, starting empty:", e);
      this.cart = [];
    }
  }

  updateCartCount() {
    const countEl = document.getElementById("cart-count");
    if (countEl) countEl.textContent = String(this.cart.length);
  }

  // --- Cart drawer ---

  addToCart(product, variant) {
    if (window.NLBLTrack) window.NLBLTrack("add_to_cart", { product_id: product.id, product_title: product.name || product.title, price: Number((variant && variant.price) || product.price) || null });
    const v = variant || {
      id: product.variant_id || "",
      title: "One size",
      price: Number(product.price) || 0,
    };
    this.cart.push({
      productId: String(product.id),
      name: product.name,
      image: product.image_url,
      variantId: String(v.id || ""),
      variantTitle: v.title || "One size",
      price: Number(v.price) || Number(product.price) || 0,
    });
    this.saveCart();
    this.updateCartCount();
    this.renderCart();
    this.pulseCart();
    this.showNotification(`Added to cart: ${product.name} (${v.title || "One size"})`);
  }

  removeCartLine(index) {
    this.cart.splice(index, 1);
    this.saveCart();
    this.updateCartCount();
    this.renderCart();
  }

  getCartTotal() {
    return this.cart.reduce((sum, line) => sum + (Number(line.price) || 0), 0);
  }

  renderCart() {
    const itemsEl = document.getElementById("cart-items");
    const emptyEl = document.getElementById("cart-empty");
    const subtotalEl = document.getElementById("cart-subtotal");
    const checkoutBtn = document.getElementById("cart-checkout-btn");
    if (!itemsEl) return;
    itemsEl.innerHTML = this.cart.map((line, i) => `
      <div class="cart-line">
        <img src="${this.escapeHtml(this.getImageUrl(line.image))}" alt="" onerror="this.style.visibility='hidden'" />
        <div class="cart-line-info">
          <strong>${this.escapeHtml(line.name)}</strong>
          <span>${this.escapeHtml(line.variantTitle)}</span>
          <span>${this.formatPrice(line.price)}</span>
        </div>
        <button type="button" class="cart-remove" data-line="${i}" aria-label="Remove from cart">&times;</button>
      </div>`).join("");
    itemsEl.querySelectorAll(".cart-remove").forEach((btn) => {
      btn.addEventListener("click", () => this.removeCartLine(Number(btn.dataset.line)));
    });
    if (emptyEl) emptyEl.style.display = this.cart.length ? "none" : "block";
    if (subtotalEl) {
      const total = this.getCartTotal();
      subtotalEl.textContent = this.discountRate()
        ? `${this.formatPrice(this.applyDiscount(total))} (FOUNDING10 −10%, was ${this.formatPrice(total)})`
        : this.formatPrice(total);
    }
    if (checkoutBtn) checkoutBtn.disabled = this.cart.length === 0;
  }

  openCart() {
    this.renderCart();
    document.getElementById("cart-backdrop")?.classList.remove("hidden");
    document.getElementById("cart-drawer")?.classList.remove("hidden");
  }

  closeCart() {
    document.getElementById("cart-backdrop")?.classList.add("hidden");
    document.getElementById("cart-drawer")?.classList.add("hidden");
  }

  // The server's paypal-log-order verifies and fulfills ONE product per
  // PayPal order, so a multi-line cart checks out one line per PayPal
  // transaction, in order. Each line becomes its own fulfilled Printify
  // order; a failed line stops the chain with the rest still in the cart.
  checkoutCart() {
    if (!this.cart.length) return;
    this.cartCheckoutQueue = [...this.cart];
    this.closeCart();
    this.checkoutNextCartLine();
  }

  checkoutNextCartLine() {
    const line = this.cartCheckoutQueue.shift();
    if (!line) {
      // Queue exhausted — if a line completed, send the buyer to the
      // thank-you page; otherwise just confirm nothing is left.
      if (this.lastCompletedOrder) {
        this.redirectToSuccess();
      } else {
        this.showNotification("All cart items ordered — thank you!");
      }
      return;
    }
    const product = this.products.find((p) => String(p.id) === line.productId);
    if (!product) {
      // Product vanished from the catalog; drop the line and continue.
      this.cart = this.cart.filter((l) => l !== line);
      this.saveCart();
      this.updateCartCount();
      this.renderCart();
      this.checkoutNextCartLine();
      return;
    }
    const variant = (product.variants || []).find((v) => String(v.id) === line.variantId)
      || { id: line.variantId, title: line.variantTitle, price: line.price };
    const remaining = this.cartCheckoutQueue.length;
    this.startPaypalCheckout(product, variant, {
      onOrderComplete: () => {
        this.cart = this.cart.filter((l) => l !== line);
        this.saveCart();
        this.updateCartCount();
        this.renderCart();
        if (remaining > 0) {
          const status = document.getElementById("paypal-checkout-status");
          if (status) status.textContent = `Item done — ${remaining} more in your cart…`;
          setTimeout(() => this.checkoutNextCartLine(), 1200);
        } else {
          // Last cart line done — send the buyer to the thank-you page.
          if (this.lastCompletedOrder) {
            this.redirectToSuccess();
          } else {
            this.showNotification("All cart items ordered — thank you!");
          }
        }
      },
    });
  }

  async initiatePaypalCheckout(productId) {
    const product = this.products.find((item) => String(item.id) === String(productId));
    if (!product) return;
    // If the buyer must pick a size first, send them to the modal so the
    // chosen variant (not just the first one) is what gets ordered.
    if (this.getEnabledVariants(product).length > 1) {
      this.openProductModal(product);
      return;
    }
    this.selectedVariant = this.getEnabledVariants(product)[0] || null;
    await this.startPaypalCheckout(product, this.selectedVariant);
  }

  async startPaypalCheckout(product, variant, opts = {}) {
    // Defensive: never open an empty PayPal panel. If there is no
    // product (a wiring bug), say so instead of showing a blank panel.
    if (!product) {
      const status = document.getElementById("paypal-checkout-status");
      if (status) status.textContent = "Something went wrong — no product selected. Please try again.";
      this.showError("No product selected for checkout.");
      return;
    }
    if (window.NLBLTrack) window.NLBLTrack("checkout_start", { product_id: product.id, product_title: product.name || product.title, price: Number((variant && variant.price) || product.price) || null });
    this.currentPaypalProduct = product;
    this.selectedVariant = variant || null;
    this.onOrderComplete = typeof opts.onOrderComplete === "function" ? opts.onOrderComplete : null;
    this.showPaypalPanel();

    try {
      await this.loadPaypalSdk();
      this.renderPaypalButton();
    } catch (error) {
      console.error(error);
      // Show the real reason in the panel (the server's 503 message says
      // exactly what's wrong, e.g. a truncated client ID) instead of only
      // the generic line — otherwise this failure is undiagnosable.
      const detail = error && error.message ? error.message : "PayPal's payment script failed to load.";
      const status = document.getElementById("paypal-checkout-status");
      if (status) status.textContent = `Unable to load PayPal checkout. ${detail}`;
      this.showError("Unable to load PayPal checkout.");
    }
  }

  showPaypalPanel() {
    const panel = document.getElementById("paypal-checkout-panel");
    const status = document.getElementById("paypal-checkout-status");
    const title = document.getElementById("paypal-product-title");
    const closeButton = document.getElementById("paypal-close");
    if (!panel || !status || !closeButton) return;

    panel.classList.remove("hidden");
    status.textContent = "";
    if (title && this.currentPaypalProduct) {
      title.textContent = `PayPal Checkout — ${this.currentPaypalProduct.name}`;
    }

    if (!closeButton.dataset.paypalListenerAttached) {
      closeButton.addEventListener("click", () => {
        panel.classList.add("hidden");
        status.textContent = "";
        const container = document.getElementById("paypal-button-container");
        if (container) {
          container.innerHTML = "";
        }
      });
      closeButton.dataset.paypalListenerAttached = "true";
    }
  }

  async loadPaypalSdk() {
    if (window.paypal) return;

    const response = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "paypal-client-id" })
    });
    const data = await response.json();
    if (!response.ok || !data.clientId) {
      throw new Error(data.error || "Failed to load PayPal configuration");
    }

    // Load the PayPal SDK script
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(data.clientId)}&currency=USD`;
      script.onload = resolve;
      // A bare event carries no message, so give the failure a real one —
      // e.g. PayPal answering HTTP 400 for an invalid client-id.
      script.onerror = () => reject(new Error("PayPal's payment script (paypal.com/sdk/js) failed to load."));
      document.head.appendChild(script);
    });

    // Wait for PayPal to fully initialize
    await this.waitForPayPal();
  }

  waitForPayPal() {
    return new Promise((resolve, reject) => {
      const maxWait = 10000; // 10 second timeout
      const startTime = Date.now();

      const checkInterval = setInterval(() => {
        if (window.paypal && window.paypal.Buttons) {
          clearInterval(checkInterval);
          resolve();
        } else if (Date.now() - startTime > maxWait) {
          clearInterval(checkInterval);
          reject(new Error("PayPal SDK failed to initialize within timeout"));
        }
      }, 100);
    });
  }

  renderPaypalButton() {
    const product = this.currentPaypalProduct;
    const container = document.getElementById("paypal-button-container");
    const status = document.getElementById("paypal-checkout-status");
    // Never leave the panel blank: if there is nothing to pay for, or the
    // PayPal SDK never loaded, say so in the panel instead of rendering
    // nothing (the old code silently returned and the panel sat empty).
    if (!container || !status) return;
    if (!product) {
      status.textContent = "Something went wrong — no product selected. Please close this and try again.";
      return;
    }
    if (!window.paypal) {
      status.textContent = "PayPal's payment script failed to load. Please close this and try again.";
      return;
    }

    const variant = this.selectedVariant;
    const variantId = variant?.id || product.variant_id || "";
    const amount = this.applyDiscount(this.getCheckoutPrice(product, variant));

    container.innerHTML = "";
    status.textContent = `Paying ${this.formatPrice(amount)} for ${product.name}${variant ? ` (${variant.title})` : ""}${this.discountRate() ? " — FOUNDING10 applied" : ""}. Made to order, ships in ~5–14 business days (US). Secure checkout by PayPal.`;

    window.paypal
      .Buttons({
        commit: true,
        style: {
          layout: 'vertical',
          color: 'blue',
          shape: 'rect',
          label: 'pay',
        },
        createOrder: (data, actions) => {
          return actions.order.create({
            // Ask PayPal for the buyer's shipping address during checkout —
            // Printify fulfillment needs it, and the old flow never asked.
            application_context: { shipping_preference: 'GET_FROM_FILE' },
            purchase_units: [
              {
                amount: { value: this.applyDiscount(this.getCheckoutPrice(product, variant)).toFixed(2) },
                description: (variant ? `${product.name} — ${variant.title}` : product.name) + (this.discountRate() ? " (FOUNDING10 -10%)" : ""),
                custom_id: String(product.id),
              },
            ],
          });
        },
        onApprove: async (data, actions) => {
          status.textContent = "Capturing your payment...";
          let order = null;
          try {
            order = await actions.order.capture();

            const variantIdNum = Number(variantId);
            const response = await fetch("/api/payments", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "paypal-log-order",
                orderID: order.id,
                productID: product.id,
                variantID: Number.isFinite(variantIdNum) && variantId !== "" ? variantIdNum : variantId,
                amount: this.applyDiscount(this.getCheckoutPrice(product, variant)),
                discountCode: this.getDiscountCode() || undefined,
              }),
            });

            const result = await response.json().catch(() => ({}));
            if (result.success) {
              status.textContent = "Payment successful! Thank you.";
              this.showNotification(`Success: ${product.name} ordered.`);
              // Remember the completed order for the thank-you page.
              this.lastCompletedOrder = { orderId: order.id, productName: product.name };
              if (typeof this.onOrderComplete === "function") {
                // Cart checkout: hand the line to the chain — the final line
                // redirects to the thank-you page when the chain finishes.
                const cb = this.onOrderComplete;
                this.onOrderComplete = null;
                cb();
            } else {
              // Single buy-now: send the buyer to the thank-you page.
              this.redirectToSuccess();
            }
            } else {
              // Capture already happened: NEVER tell the buyer to try
              // again (that invites a double payment).
              status.textContent = `Payment may have gone through — do NOT pay again. Contact us with your PayPal order ID: ${order.id}`;
              this.onOrderComplete = null;
              this.showError(result.error || "Payment received but fulfillment hit a problem. Do not pay again.");
            }
          } catch (err) {
            console.error("PayPal capture/log-order error:", err);
            this.onOrderComplete = null;
            if (order && order.id) {
              status.textContent = `Payment may have gone through — do NOT pay again. Contact us with your PayPal order ID: ${order.id}`;
              this.showError("Payment may have gone through. Do not pay again — contact us with your PayPal order ID.");
            } else {
              status.textContent = "Payment could not be completed. Please try again.";
              this.showError("PayPal payment failed");
            }
          }
        },
        onCancel: () => {
          status.textContent = "Payment cancelled. You can try again anytime.";
        },
        onError: (error) => {
          console.error("PayPal error:", error);
          status.textContent = "PayPal checkout failed. Please try again later.";
          this.showError("PayPal checkout failed.");
        },
      })
      .render("#paypal-button-container");
  }

  // Send the buyer to the thank-you page with the last completed order.
  redirectToSuccess() {
    const done = this.lastCompletedOrder;
    const params = new URLSearchParams();
    if (done?.orderId) params.set("order", done.orderId);
    if (done?.productName) params.set("product", done.productName);
    const query = params.toString();
    window.location.href = `/success.html${query ? `?${query}` : ""}`;
  }

  showNotification(message) {
    const notification = document.createElement("div");
    notification.className = "notification";
    notification.textContent = message;
    document.body.appendChild(notification);
    setTimeout(() => notification.remove(), 3000);
  }

  showError(message) {
    const error = document.createElement("div");
    error.className = "error-notification";
    error.textContent = message;
    document.body.appendChild(error);
    setTimeout(() => error.remove(), 5000);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  window.shopLoader = new NLBLShopLoader();
});
