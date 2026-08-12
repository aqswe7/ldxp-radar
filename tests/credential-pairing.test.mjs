import test from "node:test";
import assert from "node:assert/strict";
import { CredentialPairingError, CredentialPairingService } from "../src/credential-pairing.mjs";

function fixture() {
  let now = Date.parse("2026-07-28T08:00:00.000Z");
  let fill = 1;
  const service = new CredentialPairingService({
    ttlMs: 30_000,
    now: () => now,
    randomBytesFn: (size) => Buffer.alloc(size, fill++),
  });
  return {
    service,
    advance(milliseconds) {
      now += milliseconds;
    },
  };
}

function hasPairingCode(error, code) {
  return error instanceof CredentialPairingError && error.code === code;
}

test("stores only a digest and completes a pairing exactly once", async () => {
  const { service } = fixture();
  const pairing = service.create();
  const entry = service.entries.get(pairing.pairingId);

  assert.equal(typeof pairing.pairingCode, "string");
  assert.equal(entry.pairingCode, undefined);
  assert.ok(Buffer.isBuffer(entry.codeDigest));
  assert.notEqual(entry.codeDigest.toString("hex"), pairing.pairingCode);

  let validations = 0;
  const completed = await service.complete({
    pairingId: pairing.pairingId,
    pairingCode: pairing.pairingCode,
    validate: async () => {
      validations += 1;
    },
  });

  assert.equal(validations, 1);
  assert.equal(completed.status, "completed");
  assert.equal(entry.codeDigest, null);
  await assert.rejects(
    () => service.complete({
      pairingId: pairing.pairingId,
      pairingCode: pairing.pairingCode,
      validate: async () => {},
    }),
    (error) => hasPairingCode(error, "PAIRING_ALREADY_USED"),
  );
});

test("keeps a valid pairing pending when upstream token validation fails", async () => {
  const { service } = fixture();
  const pairing = service.create();

  await assert.rejects(
    () => service.complete({
      pairingId: pairing.pairingId,
      pairingCode: pairing.pairingCode,
      validate: async () => {
        throw new Error("upstream rejected token");
      },
    }),
    /upstream rejected token/,
  );
  assert.equal(service.getStatus(pairing.pairingId).status, "pending");

  const result = await service.complete({
    pairingId: pairing.pairingId,
    pairingCode: pairing.pairingCode,
    validate: async () => {},
  });
  assert.equal(result.status, "completed");
});

test("rejects cancelled, expired and repeatedly guessed pairings", async () => {
  const cancelledFixture = fixture();
  const cancelled = cancelledFixture.service.create();
  assert.equal(cancelledFixture.service.cancel(cancelled.pairingId).status, "cancelled");
  await assert.rejects(
    () => cancelledFixture.service.complete({
      pairingId: cancelled.pairingId,
      pairingCode: cancelled.pairingCode,
      validate: async () => {},
    }),
    (error) => hasPairingCode(error, "PAIRING_CANCELLED"),
  );

  const expiredFixture = fixture();
  const expired = expiredFixture.service.create();
  expiredFixture.advance(30_001);
  await assert.rejects(
    () => expiredFixture.service.complete({
      pairingId: expired.pairingId,
      pairingCode: expired.pairingCode,
      validate: async () => {},
    }),
    (error) => hasPairingCode(error, "PAIRING_EXPIRED"),
  );

  const guessedFixture = fixture();
  const guessed = guessedFixture.service.create();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(
      () => guessedFixture.service.complete({
        pairingId: guessed.pairingId,
        pairingCode: "incorrect-pairing-code-1234567890",
        validate: async () => {},
      }),
      (error) => hasPairingCode(error, "PAIRING_CODE_INVALID"),
    );
  }
  await assert.rejects(
    () => guessedFixture.service.complete({
      pairingId: guessed.pairingId,
      pairingCode: guessed.pairingCode,
      validate: async () => {},
    }),
    (error) => hasPairingCode(error, "PAIRING_BLOCKED"),
  );
});
