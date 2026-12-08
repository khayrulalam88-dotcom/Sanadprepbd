# Sanad Prep BD — Merge Manifest

Base: Local Sanadprepbd-clean project. AI Studio ZIP changes were reviewed against it.

Preserved from Local: strict auth_time validation, 30-day idle / 90-day absolute session expiry, CSPRNG session IDs, strict snapshot completeness/answer-key validation, and the latest all-paid-packages capability matrix.

Merged from AI Studio: Vite PWA DISABLE_HMR guard; default subject-practice exam fallback in Express; General + PYQ cold-cache hydration for Favourites; question-cache cold-start/version-endpoint fallback; explicit PYQ snapshot metadata; updated subject-practice regression tests; unified-system regression test.

Not copied: AI Studio's older package-access matrix, optional auth_time validation, weaker session expiry/session ID generation, and relaxed snapshot validation.

Important: This is a prepared source merge only. No build, test suite, Git commit, push, Firebase/Cloudflare migration, or deployment was performed.
