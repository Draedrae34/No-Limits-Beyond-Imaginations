# arXiv Submission Checklist — Step by Step

**Paper:** Forbidden Texts and Hidden Networks: A Computational Analysis of Ancient Religious Corpora and the Silent Spirits Legacy Meditation Engine
**Author:** Aundrae Giles · ORCID 0009-0006-4026-2891
**Already published:** SSRN abstract 7529938 · DOI 10.2139/ssrn.7529938 (Sept 26, 2026)
**Submission URL:** <https://arxiv.org/submit>

---

## Before you start

- [ ] Log in at arxiv.org (register with the same email tied to your ORCID)
- [ ] Package ready: `arxiv_submission_package.zip` (598 KB)

---

## Submission wizard — in order

### 1. Verify identity / endorsement

- First-time submitters may be asked to complete arXiv's endorsement process
- If asked: choose subject **cs.DL** and look for an endorser, OR simply proceed —
  arXiv may auto-moderate instead (normal, 1–5 business days)

### 2. License

- [ ] Choose **Creative Commons Attribution-NonCommercial (CC BY-NC)** to match your SSRN version
- [ ] If CC BY-NC isn't offered for your classification, choose **arXiv's non-exclusive license**

### 3. Subject classification

- [ ] Primary: **cs.DL** (Digital Libraries)
- [ ] Secondary (optional): **cs.CL** (Computation and Language)

### 4. Upload files — in this exact order

- [ ] `main.tex`
- [ ] `references.bib`
- [ ] `figures/enoch_dendrogram.png`
- [ ] `figures/enoch_pca.png`
- [ ] `figures/enoch_tsne.png`

> Do NOT upload paper.pdf, paper.html, or generate_pdf.py — arXiv compiles main.tex itself.

### 5. Comments to the moderator (copy/paste)

```
A version of this work is published on SSRN: DOI 10.2139/ssrn.7529938
(https://ssrn.com/abstract=7529938). Full reproducibility bundle (corpora,
code, tests, results) on Zenodo: DOI 10.5281/zenodo.23727153.
This submission links the arXiv record to both published artifacts.
Computational text analysis (NLP, stylometry, embeddings) of six ancient
religious corpora, plus the derived open-source binaural meditation system
(Silent Spirits Legacy).
```

### 6. Metadata

- [ ] Title and authors must match the SSRN version exactly
- [ ] Abstract: use the abstract from main.tex (it already matches)

### 7. Preview & compile

- [ ] arXiv builds a PDF — check the 3 figures render and the bibliography
      lists the SSRN reference (Giles, A., "Forbidden Texts and Hidden
      Networks...", SSRN 7529938)
- [ ] If compile fails, the most likely cause is a missing figure name
      mismatch — figure paths in main.tex must exactly match uploaded filenames

### 8. Agree & submit

- [ ] Read the author representations, agree, submit
- [ ] You'll receive email confirmation; note your **arXiv ID** (e.g. 2610.xxxxx)

---

## After acceptance

- [ ] Record the arXiv ID in `research/SESSION_SUMMARY.md`
- [ ] Update `arxiv-submission/README.md` with the final arXiv link
- [ ] Cross-link the arXiv ID on the SSRN abstract page (SSRN allows
      updating your abstract page with related links) — airtight timestamp chain:
      SSRN (Sept 26, 2026) → arXiv (your date)
- [ ] Add the arXiv link to the app's public Discovery page
      (`meditation-app/src/web/public/ss-discovery.html`) next to the SSRN box

---

## If arXiv declines

Moderators sometimes reject interdisciplinary or first-time work. Do not take it
personally — your SSRN publication is your priority record and cannot be taken
away. Fallbacks (in order):

1. **Zenodo** (zenodo.org) — free, instant DOI for the paper + evidence bundle,
   no moderation. This guarantees a citable second record.
2. **HAL** (hal.science) — open archive, also instant DOI.
3. **SSRN revision** — post a v2 with any updates on the existing abstract page.

Never resubmit to arXiv the same day after a rejection — revise first.
