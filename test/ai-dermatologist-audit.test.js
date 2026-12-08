const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const sharp = require("sharp");

const Admin = require("../models/adminModule");
const Analysis = require("../models/AIAnalysis");
const AuditLog = require("../models/AuditLog");
const { preparePortrait, purgeExpiredPortraits } = require("../services/aiPortraits");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("opted-in photos are encrypted, audited, blind-reviewed and expired", { skip: !uri }, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.AI_PORTRAIT_KEY = randomBytes(32).toString("hex");
  await mongoose.connect(uri, { dbName: "test_ai_audit_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const app = express();
  app.use(express.json(), cookieParser());
  const aiRoutes = require("../routes/aiAdminRoute");
  app.use("/api/admin/v1/ai", aiRoutes);
  app.get("/availability", require("../services/aiAvailability").streamAvailability);
  const legacy = express.Router();
  const adminAuth = require("../Middleware/AuthAdmin");
  legacy.get("/admin-check-auth", adminAuth, (_req, res) => res.sendStatus(200));
  legacy.get("/legacy-report", adminAuth, (_req, res) => res.sendStatus(200));
  legacy.use("/api/admin/v1/ai", aiRoutes);
  app.use("/admin", legacy);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const manager = await Admin.create({ name: "Manager", email: "manager@example.test", password: "fixture", role: "SUPER_ADMIN" });
  const reviewer = await Admin.create({ name: "Reviewer", email: "reviewer@example.test", password: "fixture", role: "SUB_ADMIN",
    roleName: "DERMATOLOGIST", permissions: [{ module: "AI_SCAN_LOGS", view: true, edit: true }] });
  const request = (actor, path, method = "GET", body, prefix = "/api/admin/v1/ai") => {
    const token = jwt.sign({ purpose: "admin-session", mfa: true, adminId: actor.id, sessionVersion: 0 }, process.env.JWT_SECRET);
    return fetch(`http://127.0.0.1:${server.address().port}${prefix}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: "admin_auth_token=" + token },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  };

  const userId = new mongoose.Types.ObjectId();
  const frame = await sharp({ create: { width: 200, height: 240, channels: 3, background: "#995533" } }).jpeg().toBuffer();
  const req = { authUserId: userId, body: { consent: "true", saveResult: "true" } };
  assert.equal(await preparePortrait(req, frame), undefined);
  req.body.savePhoto = "true";
  assert.equal(await preparePortrait({ body: req.body }, frame), undefined);
  const encryptedPhoto = await preparePortrait(req, frame);
  assert.ok(encryptedPhoto);
  assert.notEqual(encryptedPhoto, frame.toString("base64"));
  const scan = await Analysis.create({
    userId, encryptedPhoto, mode: "skin", customerOptedIn: true, consentedAt: new Date(),
    photoExpiresAt: new Date(Date.now() + 86400000),
    summary: { monk: 5 }, analysis: { skinAnalysis: { skinTypeKey: "oily",
      visibleConcerns: [{ key: "acne", severity: "Mild" }] } },
  });
  assert.equal((await Analysis.findById(scan._id).lean()).encryptedPhoto, undefined);

  assert.equal((await request(reviewer, "/legacy-report", "GET", undefined, "/admin")).status, 403);
  assert.equal((await request(reviewer, "/admin-check-auth", "GET", undefined, "/admin")).status, 200);
  assert.equal((await request(reviewer, "/audits", "GET", undefined, "/admin/api/admin/v1/ai")).status, 200);
  assert.equal((await request(reviewer, "/scans", "GET", undefined, "/admin/api/admin/v1/ai")).status, 403);
  assert.equal((await request(reviewer, "/scans")).status, 403);
  assert.equal((await request(reviewer, `/scans/${scan.id}/image`)).status, 403);
  assert.equal((await request(reviewer, "/audits", "POST", { size: 1 })).status, 403);
  const created = await request(manager, "/audits", "POST", { size: 3 });
  assert.equal(created.status, 201, await created.clone().text());
  const { batch: { _id: batchId, size } } = await created.json();
  assert.equal(size, 1);
  const path = `/audits/${batchId}`;
  assert.equal((await request(reviewer, path + "/report")).status, 403);
  const { batch } = await (await request(reviewer, path)).json();
  assert.deepEqual(Object.keys(batch.cases[0]).sort(), ["_id", "available", "completed"]);
  const reviewPath = `${path}/cases/${batch.cases[0]._id}`;
  const view = await request(reviewer, reviewPath + "/image");
  assert.equal(view.status, 200, await view.clone().text());
  assert.equal(view.headers.get("cache-control"), "no-store");
  const { image } = await view.json();
  assert.equal((await sharp(Buffer.from(image, "base64")).metadata()).width, 224);
  assert.equal(await AuditLog.countDocuments({ targetId: scan.id, action: "VIEW", adminId: reviewer._id }), 1);

  const label = { skinType: "oily", monk: 5, concerns: Object.fromEntries(
    batch.concerns.map(({ key }) => [key, key === "acne" ? "Mild" : "None"])) };
  assert.equal((await request(reviewer, reviewPath + "/label", "POST", label)).status, 200);
  assert.equal((await request(reviewer, reviewPath + "/label", "POST", label)).status, 409);
  assert.equal((await request(reviewer, reviewPath + "/image")).status, 404);
  const report = await request(manager, path + "/report");
  assert.equal(report.status, 200, await report.clone().text());
  const { rows } = await report.json();
  assert.ok(rows.some(({ concern, agreed, assessed }) => concern === "Acne" && agreed === 1 && assessed === 1));
  assert.ok(!rows.some(({ concern }) => concern === "Dark spots"));

  const trend = await request(manager, "/audits/trend");
  assert.equal(trend.status, 200);
  assert.equal((await trend.json()).batches[0]._id, batchId);

  await Analysis.updateOne({ _id: scan._id }, { $set: { photoExpiresAt: new Date(0) } });
  assert.equal((await request(manager, `/scans/${scan.id}/image`)).status, 404);
  assert.equal((await purgeExpiredPortraits()).modifiedCount, 1);
  assert.equal((await Analysis.findById(scan._id).select("+encryptedPhoto").lean()).encryptedPhoto, undefined);

  const stream = await fetch(`http://127.0.0.1:${server.address().port}/availability`, { signal: AbortSignal.timeout(3000) });
  const reader = stream.body.getReader();
  const readTo = async (value) => {
    let received = "";
    while (!received.includes(value)) {
      const piece = await reader.read();
      assert.equal(piece.done, false);
      received += Buffer.from(piece.value).toString();
    }
  };
  try {
    await readTo('"skinEnabled":true');
    const toggle = await request(manager, "/settings/kill-switch", "PATCH", { skinEnabled: false, lookEnabled: true, revision: 0 });
    assert.equal(toggle.status, 200, await toggle.clone().text());
    await readTo('"skinEnabled":false');
  } finally { await reader.cancel(); }
});
