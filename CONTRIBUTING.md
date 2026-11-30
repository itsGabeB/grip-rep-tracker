# Contributing

A simple workflow so partners don't overwrite each other's work.

## First-time setup

```bash
git clone https://github.com/<owner>/<repo-name>.git
cd <repo-name>
```

## Every time you work on something

```bash
git checkout main
git pull                          # get everyone else's latest changes
git checkout -b your-name/short-description   # e.g. sam/add-reset-button

# ...edit files, test in the browser...

git add .
git commit -m "Add reset button to controls panel"
git push -u origin your-name/short-description
```

Then open GitHub and click **Compare & pull request**. Ask a partner to look it over before merging into `main`.

## Ground rules

- Don't commit straight to `main`. Use a branch and a pull request.
- Pull before you start working, so you're editing the latest version.
- Keep each pull request to one feature or fix. Small PRs are easier to review and rarely conflict.
- Test in the browser (webcam **and** an uploaded video if you touched input handling) before opening a PR.
- Don't commit large videos or exported CSVs. `.gitignore` already blocks the common ones; put shared test videos in a shared drive instead.

## Who works where

To avoid merge conflicts, try to split work by file or section:

| Area | File |
|---|---|
| Layout and panels | `index.html` |
| Look and feel | `css/styles.css` |
| Rep-counting logic | `js/app.js` → *Repetition Logic* section |
| CSV / data export | `js/app.js` → *CSV Export* section |
| Webcam / video input | `js/app.js` → *Input Handling* section |
| Drawing overlays | `js/app.js` → *Rendering & Utils* section |

Use GitHub **Issues** to claim a task before starting it so two people don't build the same thing.
