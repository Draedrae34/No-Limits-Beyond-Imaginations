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

// Hides a product card when its image cannot load (e.g. a Printify mockup
// for a product that was deleted/unpublished). Dead products are hidden,
// never faked with a stand-in photo.
function handleProductImageError(img) {
  if (!img) return;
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

    this.init();
  }

  async init() {
    // The live Printify catalog fetch can take several seconds — show a
    // loading state immediately so the grid never sits blank.
    const grid = this.getGridContainer();
    if (grid) grid.innerHTML = '<p class="shop-loading">Loading the vault…</p>';
    await this.loadProducts();
    this.renderCategoryOptions();
    this.renderProducts(this.currentFilter);
    this.setupEventListeners();
  }

  getGridContainer() {
    return (
      document.querySelector("#shop-grid") ||
      document.querySelector(".products-grid") ||
      document.querySelector("#products-container")
    );
  }

  async loadProducts() {
    try {
      // Prefer the unified shop endpoint so Printify catalog and local product data are merged.
      const apiResponse = await fetch("/api/shop?action=list");
      if (!apiResponse.ok) {
        throw new Error("Shop API unavailable");
      }

      const apiData = await apiResponse.json();
      if (!apiData.products || !Array.isArray(apiData.products)) {
        throw new Error("Invalid shop product payload");
      }

      this.products = apiData.products.map((product) => this.normalizeProduct(product));
      return this.products;
    } catch (apiError) {
      console.warn("Shop API load failed, falling back to static source:", apiError);
    }

    // Fallback to static JSON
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
      image_url: product.image_url || product.image || product.images?.[0]?.src || product.images?.[0] || "/placeholder-product.png",
      category: product.category || "General",
      tags: Array.isArray(product.tags) ? product.tags : [],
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

  updateProductCount(count) {
    const countEl = document.getElementById("product-count");
    if (!countEl) return;
    countEl.style.display = "block";
    countEl.innerHTML = `Showing <span>${count}</span> product${count === 1 ? "" : "s"}`;
  }

  createProductCard(product) {
    const imageUrl = this.getImageUrl(product.image_url);
    const priceDisplay = this.formatPrice(product.price);
    const tagsHtml = product.tags.length
      ? `<div class="product-tags-inline">${product.tags
          .map((tag) => `<span class="product-tag-chip">${this.escapeHtml(tag)}</span>`)
          .join("")}</div>`
      : "";

     return `
       <div class="product-card quantum-card fade-in" data-product-id="${product.id}">
         <div class="product-image-wrap">
           <img src="${imageUrl}" alt="${this.escapeHtml(product.name)}" loading="lazy" onerror="handleProductImageError(this)">
           <div class="product-overlay">
             <button class="quick-view" data-id="${product.id}">Quick View</button>
           </div>
         </div>

         <div class="product-info">
           ${tagsHtml}
           <h3 class="product-title">${this.escapeHtml(product.name)}</h3>
           <p class="product-category">${this.escapeHtml(product.category)}</p>
           <p class="product-description">${this.escapeHtml(product.description)}</p>
           <div class="product-price">${priceDisplay}</div>
           <div class="product-actions">
             <button class="paypal-buy-now-btn" data-id="${product.id}">PayPal</button>
           </div>
         </div>
       </div>
    `;
   }

  renderProducts(filter = "all") {
    const container = this.getGridContainer();
    if (!container) return;

    const filtered = filter === "all"
      ? this.products
      : this.products.filter(p => (p.category || "").toLowerCase() === filter.toLowerCase());

    container.innerHTML = filtered.length
      ? filtered.map(p => this.createProductCard(p)).join("")
      : '<p class="no-products">No products found in this category.</p>';

    this.attachCardListeners();
    this.updateProductCount(filtered.length);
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

  attachCardListeners() {
    document.querySelectorAll(".paypal-buy-now-btn").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        this.initiatePaypalCheckout(button.dataset.id);
      });
    });

    document.querySelectorAll(".quick-view").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        this.showQuickView(button.dataset.id);
      });
    });

    document.querySelectorAll(".product-card").forEach((card) => {
      card.addEventListener("click", (event) => {
        if (event.target.closest(".paypal-buy-now-btn, .quick-view")) return;
        this.showQuickView(card.dataset.productId);
      });
    });
  }

  searchProducts(query) {
    const normalized = this.normalizeSearchText(query);
    const filtered = !normalized
      ? this.products
      : this.products.filter((product) => {
          const haystack = this.normalizeSearchText([
            product.name,
            product.description,
            product.category,
            ...(product.tags || []),
          ].join(" "));
          return haystack.includes(normalized);
        });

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
        this.closeProductModal();
        this.startPaypalCheckout(this.modalProduct, this.selectedVariant);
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

    this.modalProduct = product;
    const variants = this.getEnabledVariants(product);
    // Default to the first enabled variant (usually the smallest size).
    this.selectedVariant = variants[0] || null;

    imageEl.src = this.getImageUrl(product.image_url);
    imageEl.alt = product.name;
    // In the modal the buyer is already looking at this product, so a dead
    // mockup falls back to the branded placeholder instead of hiding.
    imageEl.onerror = () => {
      imageEl.onerror = null;
      imageEl.src = "/placeholder-product.png";
    };
    titleEl.textContent = product.name;
    descEl.textContent = product.description || "";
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
                `<button type="button" class="variant-option${i === 0 ? " selected" : ""}" data-variant-id="${this.escapeHtml(v.id)}">${this.escapeHtml(v.title)} — ${this.formatPrice(v.price)}</button>`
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
  }

  closeProductModal() {
    const modal = document.getElementById("product-modal");
    if (modal) modal.classList.add("hidden");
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

  updateCartCount() {
    const countEl = document.getElementById("cart-count");
    if (countEl) countEl.textContent = String(this.cart.length);
  }

  // --- Cart drawer ---

  addToCart(product, variant) {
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
    this.updateCartCount();
    this.renderCart();
    this.pulseCart();
    this.showNotification(`Added to cart: ${product.name} (${v.title || "One size"})`);
  }

  removeCartLine(index) {
    this.cart.splice(index, 1);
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
    if (subtotalEl) subtotalEl.textContent = this.formatPrice(this.getCartTotal());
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
    if (!product || !container || !status || !window.paypal) return;

    const variant = this.selectedVariant;
    const variantId = variant?.id || product.variant_id || "";
    const amount = this.getCheckoutPrice(product, variant);

    container.innerHTML = "";
    status.textContent = `Paying for ${product.name}${variant ? ` (${variant.title})` : ""}...`;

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
                amount: { value: amount.toFixed(2) },
                description: variant ? `${product.name} — ${variant.title}` : product.name,
                custom_id: String(product.id),
              },
            ],
          });
        },
        onApprove: async (data, actions) => {
          status.textContent = "Capturing your payment...";
          const order = await actions.order.capture();

          const response = await fetch("/api/payments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "paypal-log-order",
              orderID: order.id,
              productID: product.id,
              variantID: variantId,
              amount,
            }),
          });

          const result = await response.json();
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
            status.textContent = "Payment capture failed. Please try again.";
            this.onOrderComplete = null;
            this.showError(result.error || "PayPal payment failed");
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
