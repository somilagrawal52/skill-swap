// Integration Test Suite for SkillSwap Verified Certificates & LinkedIn Badges
require("dotenv").config({ path: __dirname + "/../.env" });
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const app = express();
app.use(express.json());

const authRoutes = require("../routes/auth");
const requestRoutes = require("../routes/requests");
const certificateRoutes = require("../routes/certificates");
const notificationRoutes = require("../routes/notifications");

app.use("/api/auth", authRoutes);
app.use("/api/requests", requestRoutes);
app.use("/api/certificates", certificateRoutes);
app.use("/api/notifications", notificationRoutes);

async function runCertificateTests() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/skill-swap");
  console.log("Connected to MongoDB for certificate test suite...");

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const User = require("../Models/user");
  const SwapRequest = require("../Models/swaprequest");
  const Certificate = require("../Models/certificate");
  const Notification = require("../Models/notification");
  const { issueCertificatesForSwap } = require("../controllers/certificateController");

  const apiGet = async (path, token) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  const apiPut = async (path, body, token) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  try {
    console.log("Running Verified Certificate & LinkedIn Integration Tests...");

    // Setup: Clean up existing test accounts
    await User.deleteMany({ email: { $in: ["cert_alice@test.io", "cert_bob@test.io"] } });

    const passwordHash = await bcrypt.hash("Password123!", 10);
    const alice = await User.create({
      name: "Alice Designer",
      email: "cert_alice@test.io",
      password: passwordHash,
      headline: "Lead UI/UX Architect",
      credits: 5,
    });

    const bob = await User.create({
      name: "Bob FullStack",
      email: "cert_bob@test.io",
      password: passwordHash,
      headline: "Senior Cloud Engineer",
      credits: 5,
    });

    const aliceToken = jwt.sign({ id: alice._id, role: "user" }, process.env.JWT_SECRET || "fallback_secret");
    const bobToken = jwt.sign({ id: bob._id, role: "user" }, process.env.JWT_SECRET || "fallback_secret");

    // Clean up any previous test swaps/certs
    await SwapRequest.deleteMany({
      $or: [
        { fromUser: alice._id, toUser: bob._id },
        { fromUser: bob._id, toUser: alice._id },
      ],
    });
    await Certificate.deleteMany({
      $or: [
        { recipient: alice._id },
        { recipient: bob._id },
      ],
    });
    await Notification.deleteMany({
      userId: { $in: [alice._id, bob._id] },
    });

    // 1. Create and complete an active direct barter swap
    const swap = await SwapRequest.create({
      fromUser: alice._id,
      toUser: bob._id,
      offeredSkill: "Advanced Figma Prototyping",
      requestedSkill: "Docker & Kubernetes Deployment",
      exchangeType: "direct_barter",
      status: "accepted",
      message: "Ready to exchange cloud infrastructure for design systems!",
    });

    // Complete the swap via API endpoint
    const completeRes = await apiPut(`/api/requests/complete/${swap._id}`, {}, aliceToken);
    if (completeRes.status !== 200) {
      throw new Error(`Expected HTTP 200 on swap completion, got ${completeRes.status}: ${JSON.stringify(completeRes.data)}`);
    }
    console.log("  ✓ Swap marked complete via API endpoint (HTTP 200)");

    // 2. Verify certificates were automatically generated for both parties
    const aliceCert = await Certificate.findOne({ swapId: swap._id, recipient: alice._id });
    const bobCert = await Certificate.findOne({ swapId: swap._id, recipient: bob._id });

    if (!aliceCert || !bobCert) {
      throw new Error("Certificates were not generated for both barter participants");
    }

    if (aliceCert.skillTitle !== "Docker & Kubernetes Deployment") {
      throw new Error(`Expected Alice to earn certificate in requestedSkill, got: ${aliceCert.skillTitle}`);
    }
    if (bobCert.skillTitle !== "Advanced Figma Prototyping") {
      throw new Error(`Expected Bob to earn certificate in offeredSkill, got: ${bobCert.skillTitle}`);
    }
    if (!aliceCert.certificateId.startsWith("SKILLSWAP-")) {
      throw new Error(`Invalid certificate ID format: ${aliceCert.certificateId}`);
    }
    if (!aliceCert.signatureHash || aliceCert.signatureHash.length < 32) {
      throw new Error("Missing or invalid cryptographic signatureHash");
    }
    console.log(`  ✓ Auto-generated bilateral certificates (${aliceCert.certificateId} & ${bobCert.certificateId})`);

    // 3. Test Public Verification endpoint (no auth token required)
    const verifyRes = await apiGet(`/api/certificates/${aliceCert.certificateId}`);
    if (verifyRes.status !== 200) {
      throw new Error(`Expected HTTP 200 on public certificate verification, got ${verifyRes.status}`);
    }
    if (!verifyRes.data.isValid || verifyRes.data.certificate.recipient.name !== "Alice Designer") {
      throw new Error("Public verification payload did not return correct recipient details");
    }
    if (verifyRes.data.certificate.mentor.name !== "Bob FullStack") {
      throw new Error("Public verification payload did not return correct mentor details");
    }
    console.log("  ✓ Public verification endpoint returns valid authenticated credential (HTTP 200)");

    // 4. Test 404 for non-existent certificate ID
    const notFoundRes = await apiGet("/api/certificates/SKILLSWAP-9999-NONEXISTENT");
    if (notFoundRes.status !== 404) {
      throw new Error(`Expected HTTP 404 for invalid certificate, got ${notFoundRes.status}`);
    }
    console.log("  ✓ Non-existent certificate lookup correctly rejected with HTTP 404");

    // 5. Test User Public Certificates list: GET /api/certificates/user/:userId
    const userCertsRes = await apiGet(`/api/certificates/user/${alice._id}`);
    if (userCertsRes.status !== 200 || !Array.isArray(userCertsRes.data)) {
      throw new Error(`Expected array of user certificates, got status ${userCertsRes.status}`);
    }
    if (userCertsRes.data.length !== 1 || userCertsRes.data[0].certificateId !== aliceCert.certificateId) {
      throw new Error("User certificates list did not return Alice's certificate");
    }
    console.log(`  ✓ User credentials endpoint returns ${userCertsRes.data.length} verified credential(s)`);

    // 6. Test My Certificates endpoint: GET /api/certificates/mine
    const myCertsRes = await apiGet("/api/certificates/mine", bobToken);
    if (myCertsRes.status !== 200 || myCertsRes.data.length !== 1) {
      throw new Error(`Expected 1 certificate for Bob, got ${myCertsRes.data?.length}`);
    }
    if (myCertsRes.data[0].skillTitle !== "Advanced Figma Prototyping") {
      throw new Error("Bob's certificate has unexpected skillTitle");
    }
    console.log("  ✓ Authenticated user can retrieve their earned certificates (/api/certificates/mine)");

    // 7. Test In-App Notification was generated for recipient
    const aliceNotifs = await Notification.find({
      userId: alice._id,
      type: "certificate_issued",
    });
    if (aliceNotifs.length === 0) {
      throw new Error("Recipient did not receive certificate_issued notification");
    }
    if (!aliceNotifs[0].link.includes(aliceCert.certificateId)) {
      throw new Error(`Notification link does not contain certificateId: ${aliceNotifs[0].link}`);
    }
    console.log("  ✓ Automatic in-app certificate notification delivered to recipient");

    // 8. Test Idempotency: calling issueCertificatesForSwap again does not duplicate certificates
    const secondCall = await issueCertificatesForSwap(swap._id);
    const totalAliceCerts = await Certificate.countDocuments({ swapId: swap._id, recipient: alice._id });
    if (totalAliceCerts !== 1) {
      throw new Error(`Idempotency violated: found ${totalAliceCerts} certificates for Alice on this swap`);
    }
    console.log("  ✓ Certificate issuance is strictly idempotent (no duplicates created)");

    // Cleanup test data
    await SwapRequest.deleteMany({
      $or: [
        { fromUser: alice._id, toUser: bob._id },
        { fromUser: bob._id, toUser: alice._id },
      ],
    });
    await Certificate.deleteMany({
      $or: [
        { recipient: alice._id },
        { recipient: bob._id },
      ],
    });
    await Notification.deleteMany({
      userId: { $in: [alice._id, bob._id] },
    });
    await User.deleteMany({ email: { $in: ["cert_alice@test.io", "cert_bob@test.io"] } });

    console.log("✅ All Verified Certificate & LinkedIn Integration tests passed successfully (100% assertions satisfied).");
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("❌ Certificate test suite failed:", error.message);
    server.close();
    await mongoose.disconnect();
    process.exit(1);
  }
}

runCertificateTests();
