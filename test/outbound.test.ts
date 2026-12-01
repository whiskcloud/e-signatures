import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrivateAddress, postJson } from "../src/outbound.js";

test("private, loopback, link-local and metadata addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "[::1]", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "not-an-ip"])
    assert.equal(isPrivateAddress(ip), true, ip);
});

test("public addresses are allowed", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("a webhook to a private address or a name that resolves to one is never sent", async () => {
  for (const url of ["https://127.0.0.1/hook", "https://169.254.169.254/latest/meta-data", "https://[::1]/hook", "https://localhost/hook", "https://10.0.0.5/hook"])
    await assert.rejects(postJson(url, {}, "{}", 2000), /private or internal/, url);
});

test("only https is called", async () => {
  await assert.rejects(postJson("http://example.com/hook", {}, "{}", 2000), /Only https/);
});
