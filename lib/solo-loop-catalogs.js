const archivePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const maxBytes = 24 * 1024 * 1024;
const mediaTypes = {
  mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  wav: "audio/wav", flac: "audio/flac", m4a: "audio/mp4", webm: "audio/webm",
};
const userAgent = "SoloLoopTrainer/1.0 (open music practice search)";

function text(value) {
  return [value].flat().filter(part => typeof part === "string").join(", ").trim().slice(0, 400);
}

function licenseFrom(value) {
  for (const raw of [value].flat()) {
    try {
      const url = new URL(raw);
      if (url.hostname !== "creativecommons.org") continue;
      const match = url.pathname.match(/^\/licenses\/(by|by-sa)\/(1\.0|2\.0|2\.5|3\.0|4\.0)(?:\/|$)/i);
      if (match) return { license: "CC " + match[1].toUpperCase() + " " + match[2], licenseUrl: "https://creativecommons.org/licenses/" + match[1].toLowerCase() + "/" + match[2] + "/" };
      if (url.pathname.startsWith("/publicdomain/zero/1.0")) return { license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" };
      if (url.pathname.startsWith("/publicdomain/mark/1.0")) return { license: "Public domain", licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/" };
    } catch {}
  }
  return null;
}

async function getJSON(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": userAgent }, redirect: "error", signal: AbortSignal.timeout(8500),
  });
  if (!response.ok) throw new Error("The music catalog is temporarily unavailable.");
  return response.json();
}

function archiveLicenced(metadata) {
  const usage = licenseFrom(metadata?.licenseurl);
  const artist = text(metadata?.creator);
  if (!usage || (usage.license.startsWith("CC BY") && !artist) ||
    ["true", "1"].includes(String(metadata?.["access-restricted-item"]).toLowerCase())) return null;
  return { ...usage, artist };
}

async function archiveTracks(item) {
  const data = await getJSON("https://archive.org/metadata/" + encodeURIComponent(item));
  const metadata = data.metadata;
  const usage = archiveLicenced(metadata);
  if (!usage || metadata?.mediatype !== "audio") return [];
  const matching = (data.files ?? []).filter(file => {
    const ext = file.name?.split(".").pop()?.toLowerCase();
    return file.name?.length <= 240 && !file.name.split("/").some(segment => !segment || segment === "." || segment === "..") &&
      Object.hasOwn(mediaTypes, ext) && Number(file.size) > 0 && Number(file.size) <= maxBytes &&
      !["true", "1"].includes(String(file.private).toLowerCase());
  });
  const originals = matching.filter(file => file.source === "original");
  const candidates = originals.length ? originals : matching.filter(file => file.name.toLowerCase().endsWith(".mp3"));
  return candidates.map(file => {
    const filename = file.name.split("/").at(-1);
    return {
      id: "archive:" + item + ":" + Buffer.from(file.name).toString("base64url"),
      filename, type: mediaTypes[filename.split(".").pop().toLowerCase()], ...usage,
      title: text(file.title) || (candidates.length === 1 && text(metadata.title)) || filename.replace(/\.[^.]+$/, ""),
      source: "https://archive.org/details/" + encodeURIComponent(item),
      provider: "Internet Archive",
      url: "https://archive.org/download/" + encodeURIComponent(item) + "/" + file.name.split("/").map(encodeURIComponent).join("/"),
    };
  });
}

export async function searchArchive(query) {
  const terms = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
  if (!terms?.length) return [];
  const parameters = new URLSearchParams({
    q: "mediatype:audio AND licenseurl:* AND " + terms.map(term => '"' + term + '"').join(" AND "),
    rows: "35", output: "json",
  });
  for (const field of ["identifier", "creator", "licenseurl"]) parameters.append("fl[]", field);
  const search = await getJSON("https://archive.org/advancedsearch.php?" + parameters);
  if (!Array.isArray(search.response?.docs)) throw new Error("Archive search did not return results.");
  const items = search.response.docs.filter(item => archivePattern.test(item.identifier) && archiveLicenced(item)).slice(0, 5);
  const groups = await Promise.allSettled(items.map(item => archiveTracks(item.identifier)));
  if (groups.length && groups.every(result => result.status === "rejected")) throw new Error("Archive item lookup failed.");
  return groups.flatMap(result => result.status === "fulfilled" ? result.value.slice(0, 2) : []).slice(0, 8);
}

export async function resolveArchive(id) {
  const [, item, file] = id.split(":");
  if (!archivePattern.test(item ?? "") || !/^[\w-]{1,325}$/.test(file ?? "")) return null;
  return (await archiveTracks(item)).find(track => track.id === id) ?? null;
}

function jamendoTrack(item) {
  if (item.audiodownload_allowed !== true || !/^\d{1,14}$/.test(String(item.id))) return null;
  const usage = licenseFrom(item.license_ccurl);
  const artist = text(item.artist_name);
  if (!usage || !artist || !audioHost(item.audiodownload, "jamendo")) return null;
  const title = text(item.name) || "Track " + item.id;
  return {
    id: "jamendo:" + item.id, filename: title.replace(/[\\/]/g, "_") + ".mp3",
    title, artist, type: "audio/mpeg", ...usage, provider: "Jamendo",
    source: "https://www.jamendo.com/track/" + item.id, url: item.audiodownload,
  };
}

async function jamendo(query) {
  const client = process.env.JAMENDO_CLIENT_ID?.trim();
  if (!client) return [];
  const parameters = new URLSearchParams({
    client_id: client, format: "json", limit: "25", audiodlformat: "mp32", ...query,
  });
  const data = await getJSON("https://api.jamendo.com/v3.0/tracks/?" + parameters);
  if (data.headers?.status !== "success") throw new Error("Jamendo catalog request failed.");
  return (data.results ?? []).map(jamendoTrack).filter(Boolean).slice(0, 8);
}

export function searchJamendo(search) {
  return jamendo({ search });
}

export async function resolveJamendo(id) {
  const trackId = id.slice("jamendo:".length);
  if (!/^\d{1,14}$/.test(trackId)) return null;
  return (await jamendo({ id: trackId })).find(track => track.id === id) ?? null;
}

const openverseAudio = "https://api.openverse.org/v1/audio/";
const openverseId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function freesoundTrack(item) {
  if (item.source !== "freesound" || !openverseId.test(item.id ?? "") ||
      !audioHost(item.url, "freesound") || Number(item.filesize) > maxBytes) return null;
  const source = item.foreign_landing_url;
  if (typeof source !== "string" || !/^https:\/\/freesound\.org\/people\/[\w.%+-]+\/sounds\/\d+\/?$/.test(source)) return null;
  const usage = licenseFrom(item.license_url);
  const artist = text(item.creator);
  if (!usage || (usage.license.startsWith("CC BY") && !artist)) return null;
  const title = text(item.title) || "Freesound clip";
  return {
    id: "freesound:" + item.id, filename: title.replace(/[\\/]/g, "_") + ".mp3",
    title, artist, type: "audio/mpeg", ...usage, provider: "Freesound",
    source, url: item.url,
  };
}

export async function searchFreesound(query) {
  const parameters = new URLSearchParams({
    q: query, source: "freesound", license: "cc0,pdm,by,by-sa", page_size: "16",
  });
  const data = await getJSON(openverseAudio + "?" + parameters);
  if (!Array.isArray(data.results)) throw new Error("Openverse search did not return results.");
  return data.results.map(freesoundTrack).filter(Boolean).slice(0, 8);
}

export async function resolveFreesound(id) {
  const identifier = id.slice("freesound:".length);
  if (!openverseId.test(identifier)) return null;
  const item = await getJSON(openverseAudio + identifier + "/");
  const track = freesoundTrack(item);
  return track?.id === id ? track : null;
}

export function audioHost(value, provider) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
    if (provider === "archive") return url.hostname === "archive.org" || url.hostname.endsWith(".archive.org");
    if (provider === "freesound") {
      return url.hostname === "cdn.freesound.org" && /^\/previews\/\d+\/\d+_\d+-(?:hq|lq)\.mp3$/.test(url.pathname);
    }
    if (provider === "jamendo") return url.hostname.endsWith(".jamendo.com");
    return url.hostname === "upload.wikimedia.org";
  } catch {
    return false;
  }
}
