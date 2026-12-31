# Songsheet

Open Cloudflare edge index of factual music structure, bar grids, instrument activity timelines, and verified original-release artwork references.

- **Live:** https://songsheet.rockaxel.workers.dev
- **Agent guide:** https://songsheet.rockaxel.workers.dev/llms.txt
- **OpenAPI 3.1:** https://songsheet.rockaxel.workers.dev/openapi.json

## What Songsheet hosts (and never hosts)
- **Hosted:** BPM, musical key, downbeat bars, beats, section/phrase boundaries, 4-stem activity curves (`vocal`, `drum`, `bass`, `other`), loudness, optional lyric timing skeletons (`lrclibId` + ms, zero text), canonical studio release references (Cover Art Archive / Apple Music / Deezer URLs), and known bad compilation-cover hashes.
- **Never hosted:** audio files, copyrighted lyric text (mechanically rejected on write), re-hosted cover JPEGs, or personal user library records.

## Quick usage
```bash
# Universal recording lookup
curl -H "X-Client: my-player/1.0" \
  "https://songsheet.rockaxel.workers.dev/v1/lookup?artist=Jackson+5&title=ABC&album=Feel-Good+Jams"

# Fast artwork & compilation verification
curl -H "X-Client: my-player/1.0" \
  "https://songsheet.rockaxel.workers.dev/v1/artwork/check?artist=Green+Day&title=American+Idiot&album=Classic+Rock+100+Epic+Songs"

# Full factual songsheet (JSON or Markdown)
curl -H "Accept: text/markdown" \
  "https://songsheet.rockaxel.workers.dev/v1/tracks/USRE10400888"
```
