'use strict';
/*
  Listeners' ratings and reviews of an archive song, for the Now Playing screen. A provider
  that has them exports rating(ctx, url) (url: the song's file URL in that archive) and
  returns null or:

    { source, score, scoreMax, scoreText, votes, rank, verdict,
      reviews: [{ by, date, text, score }], reviewCount,
      url,       // the page to vote and write a review on (opened in the browser)
      reviewsUrl // the page with all the reviews, if it is another one
    }

  Read-only: nothing here votes or logs in; voting happens on the site itself.
*/
const { decode, text } = require('./html');

const R64 = 'https://remix64.com';
const REVIEWS_SHOWN = 3;
const REVIEW_CHARS = 600;

const num = (s) => {
  const n = parseFloat(String(s || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const short = (s) => (s.length > REVIEW_CHARS ? `${s.slice(0, REVIEW_CHARS).replace(/\s+\S*$/, '')}…` : s);

/*
  Remix64 keeps the votes and reviews of the remixes of Remix.Kwed.Org (C64) and Amiga Remix.
  Its voting box id is the song's number at that site × 100, plus 0 for RKO and 1 for Amiga
  Remix: RKO 7413 → 741300, Amiga Remix 3838 → 383801.
    /voting/gb/box/?id=…    rating %, votes, all-time rank, verdict, the track page's path
    /track/<act>/<title>/   the listeners' reviews
*/
async function remix64(ctx, boxId, quick = false) {
  const box = `${R64}/voting/gb/box/?id=${boxId}`;
  const html = await ctx.fetchText(box);
  if (/<title>\s*Not found/i.test(html)) return null;
  const rating = /Listeners'\s*Rating\s*<br>\s*<b>\s*([\d.]+)\s*%\s*<\/b>\s*\((\d+)\s*votes?\)/i.exec(html);
  const rank = /All-Time Rank:\s*<\/td>\s*<td[^>]*>\s*(?:<b>)?\s*([\d,]+)/i.exec(html);
  const verdict = /<td class="tabCell1"[^>]*>\s*<b>([^<]+)<\/b>\s*&nbsp;\s*<img[^>]*r64_smiley/i.exec(html);
  const track = /open_r64\(&quot;(track\\?\/[^&]+)&quot;\)/.exec(html);
  const out = {
    source: 'Remix64',
    score: rating ? num(rating[1]) : null,
    scoreMax: 100,
    scoreText: rating ? `${num(rating[1])}%` : '',
    votes: rating ? Number(rating[2]) : 0,
    rank: rank ? Number(rank[1].replace(/,/g, '')) || null : null,
    verdict: verdict ? text(verdict[1]) : '',
    reviews: [],
    reviewCount: 0,
    url: box,
    reviewsUrl: track ? `${R64}/${track[1].replace(/\\\//g, '/')}` : ''
  };
  if (out.reviewsUrl && !quick) {
    try {
      const page = await ctx.fetchText(out.reviewsUrl);
      const at = page.indexOf('id="review_box"');
      const blocks = at < 0 ? [] : page.slice(at).split(/<div class="box mason_tile">/).slice(1);
      for (const b of blocks) {
        const by = /Review by\s*<a[^>]*>([^<]*)<\/a>/i.exec(b);
        if (!by) continue;
        const date = /<div class="review_date">([^<]*)<\/div>/.exec(b);
        // the last smiley is the overall rating (1–6)
        const smileys = [...b.matchAll(/data-rating="(\d)"/g)];
        // the text follows the block of scores (paragraphs, then the block's end)
        const body = /<\/p>\s*<\/div>\s*([\s\S]*?)<div class="clear">/.exec(b);
        out.reviews.push({
          by: text(by[1]),
          date: date ? text(date[1]) : '',
          score: smileys.length ? Number(smileys[smileys.length - 1][1]) : null,
          scoreMax: 6,
          text: body ? short(text(body[1])) : ''
        });
      }
      out.reviewCount = out.reviews.length;
      // the page lists them oldest first: show the newest
      out.reviews = out.reviews.slice(-REVIEWS_SHOWN).reverse();
    } catch {
      /* the rating without the reviews */
    }
  }
  return out;
}

// The Mod Archive: the module's page has the member and reviewer ratings (out of 10)
async function modArchive(ctx, moduleId) {
  const page = `https://modarchive.org/index.php?request=view_by_moduleid&query=${moduleId}`;
  const html = await ctx.fetchText(page);
  const rating = (who) => {
    const m = new RegExp(`${who} Rating:[\\s\\S]{0,300}?\\((\\d+(?:\\.\\d+)?)\\s*\\/\\s*10\\)`, 'i').exec(html);
    return m ? num(m[1]) : null;
  };
  const member = rating('Member');
  const reviewer = rating('Reviewer');
  const reviewCount = (html.match(/class=['"]mod-page-review\b/g) || []).length;
  return {
    source: 'The Mod Archive',
    score: member,
    scoreMax: 10,
    scoreText: member != null ? `${member} / 10` : '',
    reviewerScore: reviewer,
    votes: null,
    rank: null,
    verdict: '',
    reviews: [],
    reviewCount,
    url: page,
    reviewsUrl: `${page}#yourreviews`
  };
}

// ZX-Art: the tune's average vote (out of 5) from its API; voting on the tune's page
async function zxArt(ctx, tuneId) {
  const res = await ctx.fetchJson(`https://zxart.ee/api/export:zxMusic/language:eng/limit:1/filter:zxMusicId=${tuneId}`);
  const t = res && res.responseData && (res.responseData.zxMusic || [])[0];
  if (!t) return null;
  const score = num(t.rating);
  return {
    source: 'ZX-Art',
    score,
    scoreMax: 5,
    scoreText: score != null ? `${score} / 5` : '',
    votes: null,
    plays: num(t.plays),
    rank: null,
    verdict: '',
    reviews: [],
    reviewCount: 0,
    url: /^https:\/\/zxart\.ee\//.test(t.url || '') ? t.url : `https://zxart.ee/eng/music/`,
    reviewsUrl: ''
  };
}

// The rating source of a song, from its archive and file URL; quick: the score alone (the
// archive lists, one request a song), without the reviews
function ratingFor(archiveId, url, quick = false) {
  const u = String(url || '');
  let m;
  if (archiveId === 'kwed' && (m = /remix\.kwed\.org\/download\.php\/(\d+)\//.exec(u))) return (ctx) => remix64(ctx, Number(m[1]) * 100, quick);
  if (archiveId === 'amigaremix' && (m = /amigaremix\.com\/(?:listen|download|remix)\/(\d+)/.exec(u))) return (ctx) => remix64(ctx, Number(m[1]) * 100 + 1, quick);
  if (archiveId === 'modarchive' && (m = /[?&]moduleid=(\d+)/.exec(u))) return (ctx) => modArchive(ctx, m[1]);
  if (archiveId === 'zxart' && (m = /zxart\.ee\/(?:file\/id:|music\/)(\d+)/.exec(u))) return (ctx) => zxArt(ctx, m[1]);
  return null;
}

// The score as the archive lists show it: { source, score, scoreMax, scoreText, votes }
const brief = (r) => (r && r.score != null ? { source: r.source, score: r.score, scoreMax: r.scoreMax, scoreText: r.scoreText, votes: r.votes || 0 } : null);

module.exports = { ratingFor, brief, remix64, decode };
