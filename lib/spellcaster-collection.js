let connection;
let storyGameplayConsent = false;

export function setStoryGameplayConsent(consent) {
  storyGameplayConsent = consent;
}

export function takeStoryGameplayConsent() {
  const consent = storyGameplayConsent;
  storyGameplayConsent = false;
  return consent;
}
function database() {
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("spellcaster-dev-data", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records", { autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    connection = undefined;
    throw error;
  });
}

export async function saveGameplayRecord(record) {
  const db = await database();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction("records", "readwrite");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore("records").add(record);
  });
}

async function readGameplayRecords() {
  const db = await database();
  const records = await new Promise((resolve, reject) => {
    const request = db.transaction("records").objectStore("records").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return records;
}

export async function shareGameplaySession(session) {
  const records = (await readGameplayRecords()).filter(record => record.session === session);
  if (!records.length) throw new Error("There is no saved gameplay to share.");

  // Keep request bodies under the API limit even during a long run.
  const encoder = new TextEncoder();
  const chunks = [[]];
  let size = 0;
  for (const record of records) {
    const bytes = encoder.encode(JSON.stringify(record)).length + 1;
    if (chunks.at(-1).length >= 5000 || size + bytes > 2_000_000) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1).push(record);
    size += bytes;
  }

  for (const [index, batch] of chunks.entries()) {
    const response = await fetch("/api/gameplay-collection", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session, records: batch, consent: true, part: index + 1, parts: chunks.length }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? "Upload failed. Your recording is still saved locally.");
    }
  }
}
