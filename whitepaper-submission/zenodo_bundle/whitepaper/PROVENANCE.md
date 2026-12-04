# Silent Spirits Legacy — Corpus Provenance Registry

**Purpose:** File-by-file chain of origin, transformation, and claim linkage for every corpus artifact used in the whitepaper. Companion to `EVIDENCE_INDEX.md` (claim→artifact) and `SHA256SUMS` (bundle integrity). This table answers: where did each file come from, what was done to it, and which published claims depend on it.

**Computed:** 2026-11-18 · Hashes are SHA256 (first 16 hex chars shown; full hashes in `SHA256SUMS`).

---

## 1. Raw / Working Corpus Files

| File ID | Source Origin | Acquisition / Transformation | Scope / Version | SHA256 (16) | Used In Claims |
| --- | --- | --- | --- | --- | --- |
| `bible-analysis/kjv.txt` | Project Gutenberg (KJV, via `bible-analysis` pipeline) | Cleaned: boilerplate/license strip → `kjv_cleaned.txt`; working copy restored | 24,995 verses; full text | `ACD888C50866C664` | §2.1 corpus table; §2.7 specificity (79/128 wisdom chunks); §3.1–3.4 similarity & stylometry; §3.3 KJV control |
| `bible-analysis/enoch.txt` | Project Gutenberg (R.H. Charles translation) | Cleaned → `enoch_cleaned.txt` (pilar2 copy differs: 249,941 B vs 269,004 B — two cleaning passes, disclosed) | 379 segments / 156 chapter-level segments; full text | `03A9804B79ED5DB1` | §2.3, §3.2, §5.2 all Enoch stylometry; clustering thresholds 0.3/0.5/0.7 |
| `bible-analysis/thomas.txt` | Gnosis.org (Lambdin translation) | Cleaned → `thomas_cleaned.txt`; **very short corpus — below one 10,000-word chunk** | 88 sayings; ~2,600 words; full text | `66ACC127076CF3AB` | §3.2 cross-corpus TTR; §2.7 (excluded from chunk validation — disclosed); §3.4 keyword-vs-semantic divergence |
| `bible-analysis/hermetica.txt` | Public domain, G.R.S. Mead translation | Cleaned → `hermetica_cleaned.txt` (byte-stable across both pipelines) | 1,175 segments; full text | `9063E4A145DD8F6D` | §3.1 Hermetica↔Nag Hammadi contrast; §3.4 agreement rows; §3.2 TTR/burstiness |
| `bible-analysis/dead_sea_scrolls.txt` | Archive.org (Vermes transcription) — **web-page dump** | **Cleaning FAILED to extract usable text**: cleaned output ≈ working copy in size (1,181,669 B identical) — boilerplate retained. Compensating control: `dss_1qs.txt` transcription substituted | ~1.3 MB dump; **not analytically clean** | `27211AC2C71FFD60` | ⚠️ §3.2 DSS stylometric rows (TTR 0.4494, hapax 159.44) — **conditional, see Limitation 1** |
| `bible-analysis/nag_hammadi.txt` | Archive.org (Robinson edition) — **web-page dump** | **Same failure mode as DSS**: cleaned ≈ raw (1,147,406 B identical) | ~1.3 MB dump; **not analytically clean** | `27A0A043AA4920A4` | ⚠️ §3.2 Nag Hammadi rows — **conditional, see Limitation 1** |
| `bible-analysis/dss_1qs.txt` | Archive.org/manual transcription of 1QS (SBL-style transliteration) | Extracted from dump by hand/semi-automated pass; standardized via `standardize_1qs.py` | 1QS Manual of Discipline; 28,820 B | `815072C0177CE157` | §2.4, §3.3, §5.3 lacuna identification (45 lacunae) |
| `bible-analysis/dss_1qs_hebrew.txt` | Derived: `dss_1qs.txt` via `normalize_1qs_hebrew.py` | ASCII/Latin transliteration → Unicode Hebrew normalization | 1QS normalized Hebrew; 45,107 B | `36E54AAFDC8D0DC9` | §2.4, §3.3 AlephBERT inference input |

**Transformation scripts (chain of custody):** `bible-analysis/bible_analysis.py`, `cleaning_report.json`; `research/pillars/pillar2_ai_pattern/data/clean_corpora.py` + `cleaned/cleaning_report.json`; `standardize_1qs.py`; `normalize_1qs_hebrew.py`.

---

## 2. Derived Analysis Outputs (claim-linked)

| Artifact | Parent Inputs | Method | SHA256 (16) | Supports Claim |
| --- | --- | --- | --- | --- |
| `research/pillars/pillar2_ai_pattern/outputs/pillar2_full_corpora_results.json` | 6 cleaned corpora | Sentence-Transformer 384-dim embeddings, 20 chunks/corpus, cosine | `0BE6DEB6B73112A6` | §2.5, §3.1, §3.4, §5.1 keyword-vs-semantic divergence |
| `bible-analysis/outputs/sentence_transformer_analysis.json` | 6 cleaned corpora | Same model, standalone run | `808F9F7DE2BED1A9` | §2.5 implementation verification |
| `bible-analysis/outputs/enoch_hierarchical_clustering.json` | `enoch.txt` (156 segs) | Ward linkage, 155 linkages | `1528E06039F75546` | §3.2, §5.2 composite-authorship clustering |
| `bible-analysis/outputs/enoch_dendrogram.png` | clustering JSON | matplotlib render | `ED5FE07F8880CE5F` | §3.2 dendrogram figure |
| `bible-analysis/outputs/stylometry_results.json` | 6 corpora | TTR / hapax / burstiness | `5BF53AC30F73CBA5` | §3.2 stylometric table (DSS/NH rows conditional — Limitation 1) |
| `research/pillars/pillar2_ai_pattern/outputs/reconstruction_hebrew_bert.json` | `dss_1qs_hebrew.txt` | AlephBERT + trigram, 200-word windows | `0519EF36E18F701A` | §2.4, §3.3, §5.3 (model proposals requiring review — Limitation 4) |
| `research/pillars/pillar2_ai_pattern/outputs/specificity_ratio_2.667x.json` | cleaned corpora + 3 literary controls | Aggregate keyword hit-rate ratio | `8DCF89FB30601297` | §2.7 raw ratio (superseded for publication by next row) |
| `research/pillars/pillar4_frequency_principles/outputs/statistical_validation_results.json` | chunked corpora + controls | Length-normalized ratio, 10k permutations, Mann–Whitney, Cliff's δ | `2B3826C30C173211` | §2.7 validated 1.753x (95% CI 1.59–1.94; p = 1.0e-4) |
| `research/pillars/pillar4_frequency_principles/outputs/keyword_sensitivity_results.json` | corpus vocabulary | 1,000 frequency-matched null ontologies | `9E8429F245DACD8F` | §2.7 keyword-sensitivity (99.7th pct, p = 0.004) |
| `research/pillars/pillar4_frequency_principles/outputs/pillar4_frequency_principles.json` | network mapping outputs | Principle extraction (7 principles) | `7FD378544A4268D4` | §2.6, §3.5 principle→frequency mapping |
| `meditation-app/outputs/master_manifest.json` | engine outputs | Catalog: 63 WAVs + 63 viz JSONs + 63 renderers | `5EEB0DD4A74F3A01` | §2.6, §3.5, §8 manifest completeness |
| `bible-analysis/cleaning_report.json` | all raw corpora | Cleaning audit (documents DSS/NH failure) | `EE5379EC849FED08` | §3.2 data-quality note; Limitation 1 |

---

## 4. Frequency & Chakra Activation Provenance

| Layer | Element | Source | Provenance | Status |
|-------|---------|--------|------------|--------|
| **ANCIENT — primary source** | Bīja mantras (Lam, Vam, Ram, Yam, Ham, Om) | Ṣaṭ-Cakra-Nirūpaṇa (Pūrṇānanda, 1577) | Documented in primary Sanskrit text, translated by Woodroffe (1919) | **Verified ancient** |
| **ANCIENT — primary source** | Nāda-Brahman / OM creation doctrine | Vedas/Upanishads (c. 2000–1000 BCE), Bhartṛhari Vākyapadīya | Primary Sanskrit sources | **Verified ancient** |
| **ANCIENT — primary source** | Four Nāda stages (Parā→Paśyanti→Madhyamā→Vaikhari) | Yoga Upanishads (Nāda-Brahman doctrine) | Primary Sanskrit sources | **Verified ancient** |
| **ANCIENT — historical** | Ptah creates through heart+tongue (Logos) | Shabaka Stone (BM EA 498, c. 710 BCE) | British Museum primary artifact | **Verified ancient** |
| **ANCIENT — historical** | Pineal = Eye of Horus / third eye | Egyptian iconography, Descartes, Hindu tradition | Cross-cultural historical attestation | **Documented** |
| **MODERN_SYMBOLIC** | Solfeggio frequencies (396, 417, 528, 639, 741, 852 Hz) | Horowitz & Puleo, *Healing Codes for the Biological Apocalypse* (1999) | Digit-reduction of Numbers 7:12–83 verse numbers; numerological construction | **1999 construction, not ancient** |
| **MODERN_SYMBOLIC** | Extended frequencies (174, 285, 963 Hz) | Post-1999 extensions (Horowitz 2007 trademark, others) | No documented origin; added later | **Post-1999 addition** |
| **DOCUMENTED** | Fluoride accumulates in pineal gland | Luke (1997 PhD, 2001 Caries Research); MDPI Applied Sciences (2020) | Peer-reviewed | **Verified** |
| **DOCUMENTED** | Fluoride → lower IQ in children | Harvard/Choi & Grandjean (2012 EHP); JAMA Pediatrics (2019, 2025) | Peer-reviewed meta-analyses | **Verified** |

**Key distinction:** The meditation engine uses the **ancient Bīja mantras as the primary activation sounds** (Lam/Vam/Ram/Yam/Ham/Om from Ṣaṭ-Cakra-Nirūpaṇa). The solfeggio Hz are offered as an **optional modern symbolic carrier layer**, explicitly labeled as such. The app does not claim the Hz values are ancient or "perfect" — they are a 1999 numerological construction that some practitioners find useful as a modern scaffold.

---

## 5. Known Provenance Gaps (disclosed)

1. **Two divergent Enoch cleaning passes.** `bible-analysis/enoch.txt` (269,004 B) vs `pillar2/data/cleaned/enoch_cleaned.txt` (249,941 B). Both derive from the same Gutenberg source but through different cleaning scripts. Analyses should state which parent they used. *Effect: minor token-count variance; no claim depends on the delta.*
2. **DSS/Nag Hammadi cleaned ≈ raw.** Byte-size identity proves the cleaning step was a no-op for these two corpora — the web-dump boilerplate was never removed. All DSS/NH stylometric numbers carry this caveat (Limitation 1 in WHITEPAPER §7.5).
3. **Transcription chain for 1QS is partly manual.** `dss_1qs.txt` origin (manual vs semi-automated extraction from the Archive.org dump) is documented only in `cleaning_report.json`; a future bundle should attach the extraction script/log.
4. **`*.bak` files retained** next to working corpora (`kjv.txt.bak`, etc.) are pre-clean snapshots — useful for audit, should be excluded from future bundle hashes to avoid confusion.

---

## 6. Bundle Validation Checks

Run `python whitepaper-submission/validate_bundle.py` (see §5) to execute:

| Check | Status | Purpose |
| --- | --- | --- |
| File integrity (SHA256 of every registered artifact) | executable | Bundle unchanged since registration |
| Referential integrity (every artifact referenced in WHITEPAPER + EVIDENCE_INDEX exists on disk) | executable | No orphaned claims, no missing inputs |
| Manifest completeness (9 visualization JSON / 9 HTML renderers = 18 files; no audio files in trimmed manifest) | executable | Master manifest matches disk |
| JSON schema sanity (parse every registered JSON) | executable | Machine-readable outputs well-formed |
| Cleaning-effect spot check (raw vs cleaned byte comparison) | executable | Detects no-op cleaning like DSS/NH |
