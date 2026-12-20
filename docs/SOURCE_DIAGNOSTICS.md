# Source diagnostics

[Русский](SOURCE_DIAGNOSTICS_RU.md)

Run from the extension repository with Node.js 22 or later. Install development dependencies with `npm ci` first.

```powershell
npm run diagnose -- --list
npm run diagnose -- ru.mangalib --output diagnostics/mangalib.md
```

Use an ID from `--list` for this repository. The same command is available in the standard, NSFW and official repositories; each copy uses its own registrations and source code without sibling-repository dependencies.

The runner calls the real source factory and methods. It checks the website, filters, two popular catalog pages, latest titles, search, one title's details, recommendations, chapters and one available chapter's page URLs. Metadata-only sources skip reader operations. It inspects all returned cover, flag and page URLs and sends at most three image HEAD probes, sampling different origins and media kinds. Page images are not downloaded.

## Reading the result

- `missing_http_origin`: the source requested or followed a redirect to an origin absent from `network.origins`.
- `missing_image_origin`: a returned cover, flag or page uses an origin absent from `network.imageOrigins`. The app will reject it. Check the exact reported origin before updating the manifest.
- `redirect`: evidence of a possible domain/path change; the report records both locations.
- `parse_error` / `invalid_response`: a parser, required HTML field or returned DTO no longer matches the expected contract. Inspect the affected method and HTTP trace.
- `repeated_catalog_page`: the next catalog page repeats only previously returned titles; check pagination.
- `timeout`, HTTP 404 or HTTP 5xx: check the endpoint and network. Failed attempts stay in the report even if the source recovered through a mirror.
- `auth_required`, `access_denied`, `challenge_required`: anonymous access could not be verified. Check source login/browser verification in MangaLaunch. This alone does not prove a broken parser.

Result `ok` means the sampled operations passed, `warning` requires review, and `error` means a check failed or a manifest grant is missing. Exit codes are 0 for `ok`/`warning`, 1 for `error`, and 2 for invalid arguments/setup. Homepage and image HEAD failures are advisory: an API-backed source can work without its homepage, and an image GET can behave differently from HEAD.

The diagnostic host records missing grants but continues the read so it can identify the replacement origin. The application's network policy remains unchanged. The script never edits source code or manifests and never builds a package.

## Targeted checks

```powershell
# A known title and chapter, using the source's persistent IDs
npm run diagnose -- ru.mangalib --manga '206--one-piece' --chapter '1|1'

# One page, a shorter HTTP deadline and a machine-readable report
npm run diagnose -- ru.mangalib --pages 1 --timeout 8000 --output diagnostics/mangalib.json

# Suspected replacement base URL; the runner still reports missing grants
npm run diagnose -- SOURCE_ID --base-url https://new.example

# Use real filter keys/values from the source, not labels shown in the UI
npm run diagnose -- SOURCE_ID --search '' --filter 'tags=include:123'
```

Use `--filter` more than once for multiple values or keys. Filter combinations are tested only when supplied explicitly. The default search uses the first title's name; an empty result for that query is not treated as a parser failure.

For a saved source configuration, create an anonymous settings file:

```json
{
  "source": {"apiDomain": "https://api2.mangalib.me"}
}
```

```powershell
npm run diagnose -- ru.mangalib --settings diagnostics/settings.json
```

Settings are merged over declarative defaults in memory. No application settings or account cookies are read or written. Authentication is anonymous; only declarative non-secret cookie defaults, such as a desktop-view preference, are applied. Credentials in URL authority and common token query parameters are redacted from reports.

## Limits

This is a Node HTTP smoke test with a data-only HTML projection adapter, not the app's browser, native HTTP stack or JavaScript sandbox. It does not execute website scripts, solve challenges or log in. It does not validate package signatures or replace the app's permission checks.

The runner can discover a new origin through redirects and URLs returned by the tested methods. If a site disappears without publishing a redirect, it cannot reliably guess the new domain. Untested image servers, title types, pages and filter combinations may still need changes. HTTP HEAD failures can also differ from image GET behavior.

The tools and Cheerio dependency are development-only and are outside the extension runtime graph. Each independent repository includes the same portable diagnostic files and contract tests; there are no source-specific IDs or domain workarounds in the runner.
