# Catalog sources and coverage

Last checked: 2026-10-30. The app uses the providers' official public APIs, not
scrapers. These are community metadata catalogs; “official API” does not mean
that every title, description, rating or artwork was supplied by its studio.
Coverage, artwork, descriptions, ratings and episode information can be missing
or change. No provider guarantees every show or anime.

## TVmaze: available immediately

- [Official API documentation](https://www.tvmaze.com/api)
- Public catalog requests require no credentials and support browser CORS.
- Title search: `GET /search/shows?q=...`. It returns a provider-selected set of
  fuzzy matches, not an exhaustively paginated search result.
- Browse: `GET /shows?page=N`. Pages are zero based and tied to show ID ranges,
  with at most 250 records. Deleted entries can make pages short; only a **404**
  means the end. The app never interprets a short page or rate limit as the end.
- TVmaze has no global rating/name/date sort endpoint. Sorting applies to the
  loaded results. The interface states this scope. **Best match** preserves
  TVmaze's search relevance order; **Catalog order** preserves its index order.
- Anime discovery uses TVmaze's explicit **Anime** genre, not every animated
  program or every Japanese-language show. A browse operation checks at most five
  consecutive provider pages, stopping earlier after finding at least 20 matches.
  It returns the actual next provider page. An empty filtered page does not mean
  there are no more anime; search by title or continue browsing.
- Details: `GET /shows/{id}?embed=episodes`. The episode list excludes specials
  by default. The app derives known episode and season counts when available;
  these are not a promise about a show's eventual final length. Unknown counts
  remain unknown. Details are requested on demand.
- TVmaze publishes at least 20 requests per 10 seconds per IP, with 429 responses
  and potentially stricter temporary limits. The app respects `Retry-After` and
  temporarily backs off. Its shared requests have independent cancellation.
- TVmaze caches most output for an hour and show-index pages for up to 24 hours.
  This app additionally keeps up to 40 public responses in a 10-minute memory
  cache. It does not bulk-copy the complete provider catalog on startup.
- The provider permits direct links to its image CDN and says image URLs are
  immutable, so image caching is allowed.
- [TVmaze API licensing](https://www.tvmaze.com/api#licensing) is CC BY-SA. The app
  links titles to TVmaze and credits the source. Provider data remains subject to
  those attribution and ShareAlike requirements; it is not relicensed as app code.

## TMDB: optional, user-supplied access

- [Getting started](https://developer.themoviedb.org/docs/getting-started)
- [Application authentication](https://developer.themoviedb.org/docs/authentication-application)
- [Search TV](https://developer.themoviedb.org/reference/search-tv)
- [Discover TV](https://developer.themoviedb.org/reference/discover-tv)
- [Discover movies](https://developer.themoviedb.org/reference/discover-movie)
- [TV details](https://developer.themoviedb.org/reference/tv-series-details)
- [TV external IDs](https://developer.themoviedb.org/reference/tv-series-external-ids)
- [Image URLs](https://developer.themoviedb.org/docs/image-basics)
- [Rate limits](https://developer.themoviedb.org/docs/rate-limiting)
- [Usage, attribution and commercial licensing FAQ](https://developer.themoviedb.org/docs/faq)

Users supply their own **API Read Access Token**. It is kept in the current
application session, sent only to TMDB in an Authorization header, and excluded
from URLs, exports, saved settings, builds and logs. No developer or shared
credential is provided. Public metadata cache keys contain only endpoint URLs;
credentials are never cache keys or cached response data. The app never calls
TMDB account, rating-write or watchlist-write endpoints.
Changing or removing a token clears cached responses and cancels shared requests
so a subsequent request cannot reuse authorization from the previous token.

Discover endpoints can sort matching movies or TV globally. Text-search sorting
and mixed movie/TV sorting apply to the returned page and are labeled that way.
Highest-rated discovery requires at least 100 TMDB votes and states the threshold.
TMDB limits paginated requests to 500 pages; narrow the query to go further.
The anime option is **Japanese animated TV** (Animation genre and Japanese original
language), which is useful discovery but not an exhaustive definition of anime.

TV details provide known episode/season counts and external IDs. This version
does not download every TMDB season's episode list; progress can still be set
manually. IMDb IDs are used as verified identity links when available. Movie
and television IDs are namespaced separately. Titles are never automatically
merged by text similarity alone.

The current TMDB rate-limit documentation describes an upper ceiling around 40
requests per second, subject to change. All 429 responses trigger a bounded
cooldown and a useful retry message. A live browser preflight check confirmed
that TMDB allows cross-origin requests carrying an Authorization header.

TMDB's free developer terms cover **noncommercial** use with the approved logo
and this notice in About/Credits:

> This product uses the TMDB API but is not endorsed or certified by TMDB.

`public/tmdb-logo.svg` is the unmodified approved blue short logo linked from
[TMDB's official logos and attribution page](https://www.themoviedb.org/about/logos-attribution).
It was downloaded directly from
[the official SVG asset](https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg).
SHA-256: `8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c`.
The file is served locally for reliable attribution and keeps the approved
colors and aspect ratio. It is not recreated or covered by the app's code license.

Commercial use requires arranging the appropriate TMDB license. A user-supplied
token does not waive the product's licensing or attribution obligations. TMDB
does not claim ownership of all data and artwork supplied through its API.

## Providers evaluated but not enabled

**AniList:** Its [official API terms](https://github.com/AniList/docs/blob/master/docs/guide/terms-of-use.md)
prohibit competing, non-complementary anime/manga list or tracker services, and
explicitly include media data in that restriction. They also prohibit mass data
collection. Whats Next does not use AniList. A future integration would require
appropriate permission or a clearly complementary design under its terms.

**Kitsu:** Its [official API specification](https://github.com/hummingbird-me/api-docs/blob/openapi3/api/kitsu.yml)
documents public anime search, filters, sorting and pagination, and a live keyless
catalog request succeeded. Its [published web terms source](https://github.com/hummingbird-me/kitsu-web/blob/the-future/markdown/terms.md)
refers to separate API terms available on request and limits independent content
reuse. A standalone catalog license was not established during this review, so
Kitsu is deferred. Its software/specification Apache license must not be confused
with a blanket license to catalog descriptions and artwork.

## Data and interface safeguards

Provider descriptions are reduced to plain text and rendered as text. Artwork
URLs are limited to `static.tvmaze.com` and `image.tmdb.org` over HTTPS. Primary
source links are built from verified numeric provider IDs. Catalog ratings use a 0–10 scale and are labeled by source; optional enrichment
retains each source’s native scale. Missing ratings are not shown as zero.
Provider responses never execute code, and unknown/missing values do not silently
become fabricated counts, ratings or dates.


## OMDb: optional free-tier ratings enrichment

Checked 2026-10-31. [OMDb](https://www.omdbapi.com/) and its
[API specification](https://www.omdbapi.com/swagger.json) offer title lookup by
IMDb ID. The [free key tier](https://www.omdbapi.com/apikey.aspx) currently allows
1,000 requests per day. The app has no paid requirement, bundled key, subscription,
or paid-tier upsell. TVmaze remains available without any key. Optional free API
access is not unlimited access and provider terms/quotas may change.

Open a title's **More ratings → Optional OMDb ratings**, supply your own free key,
and choose **Load ratings**. This sends only the verified IMDb title ID and key,
not the user's library, playlists, progress or personal notes. There is no fuzzy
name matching or automatic/background retrieval. Only returned, validated IMDb
scores/vote counts, Rotten Tomatoes percentages and Metacritic scores are shown,
with their distinct scales and **via OMDb** attribution. Missing scores stay
missing, zero is not substituted, and an unexpected IMDb ID rejects the response.
The fetch timestamp is not claimed as the underlying rating's update timestamp.

Keys live only in memory for the current app window so users can inspect multiple
titles without re-entering a key. Ratings are discarded when the detail panel closes.
Closing/reloading the app window or choosing **Forget key and ratings** clears the key.
Editing or forgetting a key aborts all in-flight rating requests and notifies mounted
panels to discard old results. The provider cooldown is shared for this app window. Neither is added to saved library data, backups,
logs, service-worker caches, or the app build. OMDb requires `apikey` in an HTTPS
query parameter: it can appear in network diagnostics and the provider's request
logs. This is disclosed in the UI; the key is not an invisible server-side secret.
Fetches use `no-store`, omit cookies and referrers, disallow redirects, and are
limited to `https://www.omdbapi.com/`. Response bodies are bounded to 64 KiB, timeout
is 12 seconds, 429 requests cause a bounded cooldown, and there are no automatic
retries. Failures are generic; provider errors/URLs are never echoed.

OMDb publishes its content under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)
and its [legal notice](https://www.omdbapi.com/legal.htm) applies. The app identifies
OMDb as the supplier, links the license, and transforms returned score text to
source-labeled numeric displays. This is a noncommercial integration, not a blanket
commercial license or ownership claim over third-party data. It is **not** direct
IMDb, Rotten Tomatoes or Metacritic API integration. OMDb's historical
[Rotten Tomatoes legal discussion](https://github.com/omdbapi/OMDb-API/issues/5)
shows why availability must not be equated with independent permission or promised
coverage. No provider logos or licensed rating badges are reproduced.
Direct IMDb/Rotten Tomatoes licensing and MyAnimeList are deferred; no site scraping
or unofficial anime scraper is introduced.

Tests use synthetic keys and responses. No live keyed OMDb request or account
signup was performed, so real-account activation, quota and production browser/
Windows CORS behavior remain to be verified by a user who enables the option.
