# Release manifests

One file per release, named after its tag: `releases/video-v1.json` for the approved final v1, `releases/video-v1-pre.json` (or `-pre2`, ...) for working files such as renders and review recordings. Commit the manifest on dev, then push the tag on that commit; `.github/workflows/release.yml` downloads each file, checks it and creates the release (a pre-release for `-pre` tags).

```json
{
  "title": "v1: the approved final",
  "notes": "What this version is and what changed; who approved it (also in chronicle.md).",
  "files": [
    {
      "name": "film-v1.mp4",
      "url": "https://... (optional: a download address; or leave it out and give the vault below)",
      "size": 123456789,
      "sha256": "64 hex characters",
      "vault": { "id": "the sgit vault id", "path": "path in the vault", "read_key": "the vault's published read key (64 hex)" }
    }
  ]
}
```

A file comes from `url` if it has one, otherwise from the vault: the workflow installs sgit-ai 0.27.0 and runs `sgit clone <id> <dir> --read-key <read_key>` (once per vault; it fetches the whole vault, so a large vault makes a slow run). Only a vault whose read key is already public belongs here: this repository is public. Size and SHA-256 are checked either way, and nothing is published if a check fails. No file over 2 MB goes into git: the manifest is small, the file is in the release.
