/**
 * Restore user accounts/instructions from AI campaign generation logs.
 *
 * Usage: node scripts/restore-accounts.js <userId>
 * Example: node scripts/restore-accounts.js 0x2da4fa24e049b20d9b8f219b626c23a4cd42ee3b
 *
 * Add --dry-run to preview without writing.
 * Add --force to overwrite existing accounts (default: skip if accounts exist).
 */
import { MongoClient } from "mongodb";
import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../backend/.env") });

const userId = process.argv[2];
const dryRun = process.argv.includes("--dry-run");
const force = process.argv.includes("--force");

if (!userId) {
  console.log("Usage: node scripts/restore-accounts.js <userId> [--dry-run] [--force]");
  process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URL);
await client.connect();
const db = client.db("reply_guy");

const user = await db.collection("users").findOne({ _id: userId });
if (!user) {
  console.log(`User not found: ${userId}`);
  await client.close();
  process.exit(1);
}

console.log(`User: ${userId}`);
console.log(`Current xAccounts: ${(user.xAccounts || []).length}`);
console.log(`Current igAccounts: ${(user.instagramAccounts || []).length}`);
console.log(`Current xKeywords: ${(user.xKeywords || []).length}`);
console.log(`Current igKeywords: ${(user.instagramKeywords || []).length}`);

if ((user.xAccounts?.length || user.instagramAccounts?.length) && !force) {
  console.log("\nAccounts already exist. Use --force to overwrite.");
  await client.close();
  process.exit(0);
}

// Source 1: AI campaign generation logs (has full instructions)
console.log("\n--- Searching AI generation logs ---");
const genLog = await db.collection("activity_logs").findOne(
  { userId, "payload.label": "generate-step2-config" },
  { sort: { ts: -1 } }
);

let aiXAccounts = [];
let aiIGAccounts = [];

if (genLog?.payload?.response || genLog?.payload?.text || genLog?.payload?.result) {
  const text = genLog.payload.response || genLog.payload.text || genLog.payload.result;
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const config = JSON.parse(jsonMatch[0]);
      aiXAccounts = (config.xAccounts || []).map(a => ({
        handle: a.handle.replace(/^@/, ""),
        enabled: true,
        instructions: a.instructions || [],
      }));
      aiIGAccounts = (config.instagramAccounts || []).map(a => ({
        handle: a.handle.replace(/^@/, ""),
        enabled: true,
        instructions: a.instructions || [],
      }));
      console.log(`Found ${aiXAccounts.length} X accounts, ${aiIGAccounts.length} IG accounts from AI logs`);
    }
  } catch (e) {
    console.log("Failed to parse AI log:", e.message);
  }
} else {
  console.log("No AI generation logs found");
}

// Source 2: Campaign references (handles only, no instructions)
console.log("\n--- Searching campaigns ---");
const campaigns = await db.collection("campaigns").find({ userId }).toArray();
const campaignXHandles = new Set();
const campaignIGHandles = new Set();
for (const c of campaigns) {
  for (const h of (c.xAccounts || [])) campaignXHandles.add(h);
  for (const h of (c.instagramAccounts || [])) campaignIGHandles.add(h);
}
console.log(`Found ${campaignXHandles.size} X handles, ${campaignIGHandles.size} IG handles from campaigns`);

// Source 3: Account states and comment history
console.log("\n--- Searching comment history ---");
const states = await db.collection("account_states").find({ userId }).toArray();
const comments = await db.collection("commented_posts").find({ userId, accountHandle: { $exists: true } }).toArray();
const historyXHandles = new Set();
const historyIGHandles = new Set();
for (const s of states) {
  const parts = s._id.split(":");
  if (parts[1] === "x") historyXHandles.add(parts[2]);
  else if (parts[1] === "instagram") historyIGHandles.add(parts[2]);
}
for (const c of comments) {
  if (c.accountHandle) {
    if (c.platform === "x") historyXHandles.add(c.accountHandle);
    else if (c.platform === "instagram") historyIGHandles.add(c.accountHandle);
  }
}
console.log(`Found ${historyXHandles.size} X handles, ${historyIGHandles.size} IG handles from history`);

// Merge: AI accounts (with instructions) take priority, then fill in from campaigns/history
const aiXMap = new Map(aiXAccounts.map(a => [a.handle.toLowerCase(), a]));
const aiIGMap = new Map(aiIGAccounts.map(a => [a.handle.toLowerCase(), a]));

// Add campaign handles not in AI results
for (const h of campaignXHandles) {
  if (!aiXMap.has(h.toLowerCase())) {
    aiXMap.set(h.toLowerCase(), { handle: h, enabled: true, instructions: [] });
  }
}
for (const h of campaignIGHandles) {
  if (!aiIGMap.has(h.toLowerCase())) {
    aiIGMap.set(h.toLowerCase(), { handle: h, enabled: true, instructions: [] });
  }
}

// Add history handles not already present
for (const h of historyXHandles) {
  if (!aiXMap.has(h.toLowerCase())) {
    aiXMap.set(h.toLowerCase(), { handle: h, enabled: true, instructions: [] });
  }
}
for (const h of historyIGHandles) {
  if (!aiIGMap.has(h.toLowerCase())) {
    aiIGMap.set(h.toLowerCase(), { handle: h, enabled: true, instructions: [] });
  }
}

const finalX = [...aiXMap.values()];
const finalIG = [...aiIGMap.values()];

console.log("\n=== Restore Summary ===");
console.log(`X accounts: ${finalX.length} (${finalX.filter(a => a.instructions.length > 0).length} with instructions)`);
finalX.forEach(a => console.log(`  ${a.handle} — ${a.instructions.length} instructions`));
console.log(`IG accounts: ${finalIG.length} (${finalIG.filter(a => a.instructions.length > 0).length} with instructions)`);
finalIG.forEach(a => console.log(`  ${a.handle} — ${a.instructions.length} instructions`));

if (dryRun) {
  console.log("\n[DRY RUN] No changes written.");
  await client.close();
  process.exit(0);
}

const result = await db.collection("users").updateOne(
  { _id: userId },
  { $set: { xAccounts: finalX, instagramAccounts: finalIG } }
);

console.log(`\nRestored: ${result.modifiedCount ? "success" : "no changes"}`);
await client.close();
