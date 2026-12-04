# Releasing a video

The final video never goes into git (no file over 2 MB does; see `.github/ci/size-check.mjs`). Each approved version is a GitHub Release of this repository:

1. The version is approved (by its reviewer, with the approval in `chronicle.md`).
2. The cell commits `releases/video-vN.json` (releases/README.md) on dev and pushes the tag `video-vN` on that commit; `.github/workflows/release.yml` downloads the file, checks its size and SHA-256, and creates the release with the file attached. Large working files (renders, review recordings) go the same way as pre-releases, tagged `video-vN-pre`.
3. The cell adds the version to `site/video/index.html` (and `cell.json`), with the release link, and records it in `chronicle.md`.

Working media (clips, voice, drafts) stay in the cell's sgit vault, not in git.
