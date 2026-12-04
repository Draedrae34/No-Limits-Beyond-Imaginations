FINAL PACKAGE STRUCTURE & CHECKLIST

Last updated: 2026-10-05

Purpose: clear, reproducible instructions and file list for assembling the final public submission (paper + app release) and the private research archive.

A. Public Submission Package (what to release publicly)
- Location: new public repo or release zip (recommended name: silent-spirits-legacy-release-v1.zip)

Include exactly:
1. whitepaper-submission/WHITEPAPER.md (finalized manuscript)
2. whitepaper-submission/EVIDENCE_INDEX.md (pruned to public evidence only)
3. whitepaper-submission/SUBMISSION_CHECKLIST.md
4. FINAL_CLAIMS_VERIFICATION.md (this file)
5. README_PUBLIC.md (concise project summary and usage)
6. LICENSE (choose one: CC BY 4.0 for paper/data; MIT for code recommended)
7. meditation-app/ (only the final app subset below)
   - meditation-app/src/web/player.html
   - meditation-app/src/web/server.py
   - meditation-app/outputs/master_manifest.json
   - meditation-app/outputs/audio/ (OPTIONAL: provide small preview clips OR provide a download link)
   - meditation-app/outputs/visuals/ (OPTIONAL: include sample JSONs or screenshots)
   - start-server.bat / START-APP.bat
   - README_DEPLOY.md (local setup steps)
8. public/ (landing pages + minimal assets used in demo)
9. docs/ (usage guide, reproducibility steps, how to verify manifest)
10. supplementary/ (optional; small zipped artifacts described in Evidence checklist)

Important: do NOT include raw private research corpora (bible-analysis raw inputs, passwords, .env files, or any file flagged private in EVIDENCE_INDEX). Remove or redact .env.monocle and any secret keys before release.

B. Private Research Archive (what stays private / separate)
- Keep in the master archive repo (the current root) OR move to a private repo (recommended)
- Include:
  - bible-analysis/ (full raw corpora input files and intermediate outputs)
  - research/pillars/**/data/cleaned/ (raw cleaned corpora if they contain private/dubious sources)
  - notebooks/ and intermediate analysis scripts not required for replication
  - any keys, credentials, API tokens, or communication logs
  - detailed reconstruction outputs (if you prefer to keep them private until reviewed)

C. Supplementary Materials (attach to public submission as "Supplementary.zip")
- Test logs (tests/test_*.py runs and output)
- Spectral verification screenshots and small CSVs for representative WAVs
- Statistical validation raw outputs (permutation logs, seed, random states)
- Example visualization JSONs (1 per chakra) and 1 HTML renderer sample
- SHA256SUMS for all public files included

D. Packaging checklist / commands (Windows)

1. Finalize WHITEPAPER.md and EVIDENCE_INDEX.md and FINAL_CLAIMS_VERIFICATION.md
2. Clean sensitive files:
   - git rm --cached .env.monocle || move it out of tree
   - remove node_modules from release
3. Create a release folder and copy only included files:
   - mkdir C:\tmp\ssl-release
   - xcopy /E /I D:\Projects\Silent-Spirits-Legacy\whitepaper-submission C:\tmp\ssl-release\whitepaper-submission
   - xcopy D:\Projects\Silent-Spirits-Legacy\meditation-app\src\web\player.html C:\tmp\ssl-release\meditation-app\src\web\player.html
   - copy master_manifest.json and README_DEPLOY.md and start-server.bat
4. Generate supplementary artifacts (run tests & spectral verification):
   - .\.venv\Scripts\python.exe -m pytest tests --maxfail=1 --disable-warnings -q > C:\tmp\ssl-release\supplementary\test_run.log
   - python scripts/spectral_verify.py --files meditation-app/outputs/audio/base_*.wav --out supplementary/spectral_csvs
5. Create SHA256SUMS for the release folder:
   - powershell -Command "Get-ChildItem -Recurse C:\tmp\ssl-release | Where-Object { -not $_.PSIsContainer } | Get-FileHash -Algorithm SHA256 | Format-Table -AutoSize > C:\tmp\ssl-release\SHA256SUMS.txt"
6. Zip the release:
   - powershell -Command "Compress-Archive -Path C:\tmp\ssl-release\* -DestinationPath D:\Projects\Silent-Spirits-Legacy\share-package\silent-spirits-legacy-release-v1.zip -Force"
7. Confirm final integrity by computing SHA256 on the ZIP and storing in whitepaper-submission/SHA256SUMS

E. Licensing & submission metadata
- Paper: CC BY 4.0 recommended (permits reuse with attribution)
- Code: MIT recommended for code in meditation-app/src (keeps adoption friendly)
- Data: CC BY-NC or CC BY (decide: if you want commercial control, use BY-NC; otherwise BY for openness)
- Add an AUTHORS.md with canonical author name, ORCID, contact email (use the whitepaper-submission metadata)

F. Submission checklist (final pass before sending to journal/SSRN)
- [ ] WHITEPAPER.md final text (abstract, methods, results, limitations)
- [ ] FINAL_CLAIMS_VERIFICATION.md up to date
- [ ] EVIDENCE_INDEX.md contains exact file paths and SHA256 for evidence files
- [ ] Supplementary.zip contains spectral logs, test logs, and raw statistical outputs
- [ ] Public release ZIP assembled and SHA256 recorded
- [ ] .env.monocle and any secret keys removed from public package and Git history scrubbed if necessary
- [ ] License files added to public release
- [ ] README_PUBLIC.md prepared for press and reviewers (what to test and how)

G. Post-release decisions
- Register DOI (Zenodo) for the release ZIP if desired (you already have zenodo_bundle_v1.zip in repository)
- Use share-package-local.zip as internal QA; publish silent-spirits-legacy-release-v1.zip as the canonical public release when ready

---

If you want, I will now:
1) assemble the Supplementary.zip with the existing tests output and sample spectral checks (I will run tests and produce the logs), and
2) create the public release zip under share-package named silent-spirits-legacy-release-v1.zip (excluding private corpora and .env files).

Tell me which of (1) or (2) to run first (recommended: run tests & produce Supplementary.zip first).