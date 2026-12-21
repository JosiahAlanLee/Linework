# Claude conservatism audit: Linework

Date: 2026-12-21

## Scope

Pattern-based review of the Claude-touched browser application, engine normalization, worker fallback, and tests. This was not exhaustive. Recommendations only; no source files were changed.

## Findings

### Simplification candidate: narrow the main-thread fallback

[dist/app.mjs](https://github.com/JosiahAlanLee/Linework/blob/c2a2b5e754066eedad5847c182f9785464f578d0/dist/app.mjs) calls `fallbackGenerate` at lines 556-563 and provides an export fallback at lines 666-699 after worker errors. Running on the main thread after any worker error can hide worker bugs and duplicates worker logic. Use the fallback when Worker construction is unsupported, surface runtime worker errors, and share one implementation where practical.

### Simplification candidate: separate migration from validation

[dist/engine.mjs](https://github.com/JosiahAlanLee/Linework/blob/c2a2b5e754066eedad5847c182f9785464f578d0/dist/engine.mjs), lines 111-170, silently clamps or defaults invalid current recipes. Distinguish legacy-recipe migration from current v3 validation so a current invalid recipe is not mistaken for an old one. Existing tests explicitly expect sanitization, so a later code change must update those tests deliberately.

### Intentional safeguards to keep

Confirmation dialogs and export-state guards in [dist/app.mjs](https://github.com/JosiahAlanLee/Linework/blob/c2a2b5e754066eedad5847c182f9785464f578d0/dist/app.mjs) around lines 713, 766, and 772 prevent destructive or conflicting user actions. Keep them.

## Verification

Documentation-only report. No test suite was run, and no source file was changed.
