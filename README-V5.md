# Quizly V5 — Learn and set editor update

## Upgrade without losing your library

1. Open your current app in your existing browser and go to **Study tools → Download backup**. Keep that JSON somewhere safe.
2. Close the app's tabs. Extract this archive and copy the contents of its `Quizlet/` folder over the equivalent files in your existing app folder. The standalone `index.html` is the launch file; the other source companions are synchronized for future development. Do not remove or replace your own existing `.git` folder.
3. Reopen the app using the same browser profile and the same file path or local server address. The existing Quizly local-storage schema is unchanged. If you open it under a different path/origin, a browser may show a separate library; use the backup restore tool if needed.
4. If you use the offline service worker, reload while online to pick up the new version.

## Learn

- Choose term or definition direction, mixed/choice/written mode, and all/due/starred cards.
- Mixed mode uses recognition followed by written recall; missed cards return in a subsequent round. Each round has a fixed question count, and the mastery count never decreases within a session.
- Written answers ignore ordinary case and spacing differences, but preserve accents and punctuation by default. Forgiving answers are optional; recognized commands and symbolic expressions retain strict comparison.
- A one-card set or a set with no useful distractors automatically uses written answers. Shared prompts can have multiple valid answers.
- Press 1–4 for multiple-choice answers; Enter checks written responses or continues after feedback. Shift+Enter inserts a newline.
- Save & exit preserves the current question, answers, and round locally for that set. Returning to Learn resumes the session; editing the set invalidates its old session. Finish session records the attempt history and lists cards to revisit.

## Set editor

- Live flags detect identical pairs, capitalization/spacing variations, shared terms with different definitions, shared definitions with different terms, and optional matches in other sets.
- Matching multiple definitions or terms may be intentional. Accents and punctuation are preserved for exact matching. No card is automatically deleted.
- Review flags to jump to affected rows. Bulk removal only removes later identical pairs and asks first. Save with intentional identical pairs after confirmation.
- Incomplete nonblank cards cannot be silently discarded at save. Finish or remove them. Import preview identifies repeated identical rows, and the editor scans the imported cards after import.
- Set save now opens the study-set overview.

## Verification

The included dependency-free Node test reads the actual inline JavaScript and executes its application logic with a minimal DOM/storage adapter:
```sh
cd Quizlet
node tests/core.test.cjs
```
It covers fixed learning rounds, wrong answers and retries, pause/resume, session logging, single-card fallback, accents and command comparison, reversed direction, due/starred scopes, session invalidation after editing, all duplicate categories, import parsing, review scanning, incomplete-card blocking, duplicate confirmation, bulk removal, and saving. Static HTML IDs and JavaScript syntax were checked.

A full visual/browser interaction run was not possible in the build environment (the browser blocked local-file previews). Recommended final manual check on your device: create a set with a duplicate, import some cards, remove repeated pairs, save and open Learn; complete a mixed-mode round, then reload to confirm resume. Check the desktop and mobile layouts and switch themes.

The archive excludes the prior Git metadata and macOS temporary metadata. Your original archive is unchanged.
