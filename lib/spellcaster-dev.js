import { elements } from "./spellcaster-game";

export const samplesPerRune = 10;

let connection;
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

export async function saveDevRecord(record) {
  const db = await database();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction("records", "readwrite");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore("records").add(record);
  });
}

async function readDevRecords() {
  const db = await database();
  const records = await new Promise((resolve, reject) => {
    const request = db.transaction("records").objectStore("records").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return records;
}

export async function shareDevSession(session, code) {
  const records = (await readDevRecords()).filter(record => record.session === session);
  const response = await fetch("/api/dev-collection", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session, records, consent: true, code }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? "Upload failed. Your recording is still saved locally.");
  }
}

export async function exportDevRecords() {
  const records = await readDevRecords();
  if (!records.length) return false;
  const url = URL.createObjectURL(new Blob([
    JSON.stringify({
      schemaVersion: 2,
      modelInput: { shape: [1, 1, 28, 28], dtype: "float32", range: [0, 1], classOrder: elements },
      records,
    }),
  ], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "spellcaster-dev-data.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
