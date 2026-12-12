"use strict";
/* ============================================================================
   Richwell Canteen - JSON file storage
   Course CC 113b, week 11: encode, decode, read and write JSON files.

   JSON.stringify() does the work of json_encode() in PHP.
   JSON.parse() does the work of json_decode() in PHP.
   The functions below write and read a real file on disk, so the staff can
   keep a backup of the database as JSON.
   ============================================================================ */
const fs = require("node:fs");
const path = require("node:path");

/** Encode `data` as a JSON file in `dir`. Returns the full file path. */
function writeJsonFile(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
  return file;
}

/** Decode a JSON file from disk. */
function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** A safe file name, for example "richwell-canteen-export-2026-12-12T08-30-00-000Z.json". */
function jsonFileName(prefix, when = new Date()) {
  return `${prefix}-${when.toISOString().replace(/[:.]/g, "-")}.json`;
}

module.exports = { writeJsonFile, readJsonFile, jsonFileName };
