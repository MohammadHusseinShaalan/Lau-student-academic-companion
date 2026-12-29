import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { getAuthSecret, requireAdmin, requireAuth, signAuthToken } from "../server/middleware/auth.js";

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("signAuthToken creates a verifiable short-lived user token", () => {
  const token = signAuthToken({ id: 42, email: "Student@Example.com", role: "student" });
  const payload = jwt.verify(token, getAuthSecret());
  assert.equal(payload.email, "Student@Example.com");
  assert.equal(payload.role, "student");
  assert.equal(payload.sub, "42");
});

test("requireAuth rejects a missing bearer token", () => {
  const response = createResponse();
  let nextCalled = false;
  requireAuth({ headers: {} }, response, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 401);
});

test("requireAdmin rejects a student token", () => {
  const response = createResponse();
  const token = signAuthToken({ id: 42, email: "student@example.com", role: "student" });
  let nextCalled = false;
  requireAdmin({ headers: { authorization: `Bearer ${token}` } }, response, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
});
