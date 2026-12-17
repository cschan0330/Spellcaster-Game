import { audioHost, resolveArchive, resolveFreesound, resolveJamendo, searchArchive, searchFreesound, searchJamendo } from "../../../lib/solo-loop-catalogs.js";

const API = "https://commons.wikimedia.org/w/api.php";
const MAX_BYTES = 24 * 1024 * 1024;
const AUDIO_TYPES = new Map([
  ["mp3", "audio/mpeg"], ["ogg", "audio/ogg"], ["oga", "audio/ogg"],
  ["opus", "audio/ogg"], ["wav", "audio/wav"], ["flac", "audio/flac"],
  ["m4a", "audio/mp4"], ["webm", "audio/webm"],
]);
const licensePattern = /^(?:CC BY(?:-SA)? (?:2\.0|2\.5|3\.0|4\.0)|CC0(?: 1\.0)?|Public domain)$/i;
const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function plainText(value) {
  return (value || "").replace(/<[^>]*>/g, " ").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
    if (key[0] !== "#") return entities[key.toLowerCase()] ?? entity;
    const hexadecimal = key[1].toLowerCase() === "x";
    const code = Number.parseInt(key.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }).replace(/\s+/g, " ").trim().slice(0, 400);
}

function publicUrl(value, host) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === host && !url.port && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function trackFromPage(page) {
  const info = page.imageinfo?.[0];
  const filename = page.title?.replace(/^File:/, "") || "";
  const extension = filename.split(".").pop()?.toLowerCase();
  const type = AUDIO_TYPES.get(extension);
  const url = publicUrl(info?.url, "upload.wikimedia.org");
  if (!type || !url || !info.size || info.size > MAX_BYTES) return null;
  if (!info.mime?.startsWith("audio/") && info.mime !== "application/ogg" && !(extension === "webm" && info.mime === "video/webm")) return null;

  const license = plainText(info.extmetadata?.LicenseShortName?.value);
  if (!licensePattern.test(license)) return null;
  const artist = plainText(info.extmetadata?.Attribution?.value || info.extmetadata?.Artist?.value);
  const licenseUrl = publicUrl(info.extmetadata?.LicenseUrl?.value?.replace(/^http:/, "https:"), "creativecommons.org");
  if (license.startsWith("CC BY") && (!artist || !licenseUrl)) return null;

  return {
    id: page.pageid, filename, type, url, license, licenseUrl, artist, provider: "Wikimedia Commons",
    title: plainText(info.extmetadata?.ObjectName?.value) || filename.replace(/\.[^.]+$/, ""),
    source: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(page.title.replaceAll(" ", "_")),
  };
}

const agent = { "User-Agent": "SoloLoopTrainer/1.0 (Wikimedia Commons music practice)" };

async function commons(parameters) {
  const url = new URL(API);
  url.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2",
    prop: "imageinfo", iiprop: "url|mime|size|extmetadata",
    iiextmetadatafilter: "Attribution|Artist|LicenseShortName|LicenseUrl|ObjectName",
    ...parameters,
  }).toString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, { headers: agent, signal: AbortSignal.timeout(10000), redirect: "error" });
    const result = response.ok ? await response.json() : null;
    const busy = [429, 503].includes(response.status) ||
      ["cirrussearch-too-busy-error", "maxlag"].includes(result?.error?.code);
    if (!busy) {
      if (!result || result.error) throw new Error("Commons metadata request failed");
      return result.query?.pages ?? [];
    }
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 750));
  }
  return null;
}

async function fetchAudio(address, provider) {
  for (let hops = 0; hops < 4; hops++) {
    if (!audioHost(address, provider)) throw new Error("Unsupported audio host");
    const response = await fetch(address, { headers: agent, signal: AbortSignal.timeout(45000), redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) break;
    address = new URL(location, address).href;
  }
  throw new Error("Audio redirect failed");
}

async function loadTrack(id, res) {
  if (typeof id !== "string" || id.length > 460) {
    return res.status(400).json({ error: "Choose a track from the music results." });
  }
  let track;
  let provider = "commons";
  if (id.startsWith("archive:")) {
    provider = "archive";
    track = await resolveArchive(id);
  } else if (id.startsWith("freesound:")) {
    provider = "freesound";
    track = await resolveFreesound(id);
  } else if (id.startsWith("jamendo:")) {
    provider = "jamendo";
    track = await resolveJamendo(id);
  } else if (/^[1-9]\d{0,14}$/.test(id)) {
    const pages = await commons({ pageids: id });
    if (!pages) return unavailable(res);
    track = pages[0] && trackFromPage(pages[0]);
  }
  if (!track) return res.status(404).json({ error: "This open recording is no longer available." });
  const media = await fetchAudio(track.url, provider);
  if (!media.ok || !media.body) throw new Error("Audio request failed");
  if (Number(media.headers.get("content-length")) > MAX_BYTES) {
    await media.body.cancel();
    return res.status(413).json({ error: "This recording is larger than 24 MB." });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of media.body) {
    size += chunk.length;
    if (size > MAX_BYTES) return res.status(413).json({ error: "This recording is larger than 24 MB." });
    chunks.push(chunk);
  }
  if (!size) return res.status(502).json({ error: "The source returned an empty recording. Try a different result." });
  res.setHeader("Content-Type", track.type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.status(200).send(Buffer.concat(chunks, size));
}

function unavailable(res) {
  return res.status(503).json({ error: "Wikimedia Commons is busy. Try again shortly, or use Load music to open a file." });
}

export default async function music(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Use GET for the music library." });
  }
  const loading = req.query.file !== undefined;
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!loading && (!query || query.length > 120)) {
    return res.status(400).json({ error: "Enter a search of 1–120 characters." });
  }
  try {
    if (loading) return await loadTrack(req.query.file, res);
    const catalogs = [
      { name: "Wikimedia Commons", work: commons({
        generator: "search", gsrnamespace: "6", gsrlimit: "30", gsrsearch: "filetype:audio " + query,
      }).then(pages => {
        if (!pages) throw new Error("Commons is busy");
        return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(trackFromPage).filter(Boolean).slice(0, 10);
      }) },
      { name: "Internet Archive", work: searchArchive(query) },
      { name: "Freesound", work: searchFreesound(query) },
    ];
    if (process.env.JAMENDO_CLIENT_ID?.trim()) catalogs.push({ name: "Jamendo", work: searchJamendo(query) });
    const results = await Promise.allSettled(catalogs.map(catalog => catalog.work));
    const partial = results.flatMap((result, i) => result.status === "rejected" ? [catalogs[i].name] : []);
    if (partial.length === catalogs.length) {
      return res.status(503).json({ error: "The music catalogs are temporarily unavailable. Try again or use Load music." });
    }
    const rows = results.map(result => result.status === "fulfilled" ? result.value : []);
    const tracks = [];
    const seen = new Set();
    for (let index = 0; index < Math.max(...rows.map(group => group.length)); index++) {
      for (const group of rows) {
        const row = group[index];
        if (!row || seen.has(row.id)) continue;
        const { url, ...track } = row;
        seen.add(track.id);
        tracks.push(track);
      }
    }
    return res.status(200).json({ tracks: tracks.slice(0, 20), partial });
  } catch {
    return res.status(502).json({ error: loading ? "The recording could not be loaded from its source. Try again or choose a different result."
      : "The open music search is temporarily unavailable." });
  }
}

export const config = { api: { responseLimit: false } };
