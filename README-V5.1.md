# Quizly V5.1 — Answer selection and bilingual pronunciation

## Upgrade safely
1. Before replacing files, open the existing application and use **Study tools → Download backup**. Keep the backup.
2. Close old app tabs and extract this ZIP. Copy the contents of its `Quizlet/` directory over the files in your existing Quizlet project. Keep your own Git metadata and other files.
3. Reopen the same `index.html` path or the same local server URL, in the same browser profile. Confirm **Quizly 5.1** appears in the sidebar. Reload while online if using an installed offline web app. Do not clear website data to troubleshoot.
4. If your original sets are missing because you launched from a different file path or server origin, restore the backup in Study tools.

## Answer controls
- Learn and Quiz answer buttons remain independent of the speaker buttons.
- Fixed a progress-saving failure path that could stop grading after a browser storage rejection or an invalid saved review interval; review scheduling now updates in the same database operation as progress. A warning appears if changes can only be kept in the current tab; the backup export includes unsaved changes in that case.
- Match tiles are native buttons with desktop drag and drop still available. Keyboard Space and Enter activate focused buttons normally, rather than also flipping or submitting the card.
- Existing sets, progress, drafts and duplicates review are retained.

## Pronunciation
- Use the **FR/EN speaker** on the visible side of a flashcard, in the set preview and term list, or on the questions and options of study modes.
- **Read both sides** reads the term and then the definition with the appropriate voice for each side.
- **Audio languages** allows choosing **Auto**, **French (France)**, or **English (US)** independently for terms and definitions. Choose explicit languages for the most reliable pronunciation, including reversed decks and ambiguous spellings like *chat* or *pain*. Existing cards do not need to be recreated.
- Auto estimates the language of each column from the deck. Common English annotations such as `(formal)` are read in English even beside French text. Auto is a heuristic, not a universal language detector.
- The app uses Web Speech Synthesis and the voices available in the device/browser. It prefers the requested region, then another voice of the same language. It will show a message instead of silently pronouncing a French card with an English voice if no French voice is available. Playback requires no app-specific API key.

## Testing
Run the dependency-free Node test:
```sh
cd Quizlet
node tests/core.test.cjs
```

The test exercises the actual inline scripts with a DOM/storage/voice adapter: answer clicks for Learn, Quiz, Match, Speed Round and Lesson; grading for Write and True/False; a simulated browser storage write rejection; malformed old progress; voice routing, reverse decks, common usage annotations, read-both sequencing and audio clicks that do not submit answers. Previous set editor, Learn and import regression tests also run. Syntax, HTML structure and ZIP integrity were checked.

Actual browser audio playback and visual pointer/touch behavior on the user's device were not available for testing here. After upgrading, select an answer in Learn; the correct/incorrect feedback and Continue should appear immediately. Then try the FR speaker on a French term and EN on its definition.
