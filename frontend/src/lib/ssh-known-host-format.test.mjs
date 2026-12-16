import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sshKnownHostAddress,
  sshKnownHostFingerprintShort,
} from './ssh-known-host-format.ts';

test('sshKnownHostAddress formats single hosts with default or explicit port', () => {
  assert.equal(sshKnownHostAddress('example.com'), 'example.com:22');
  assert.equal(sshKnownHostAddress('10.0.0.1:2222'), '10.0.0.1:2222');
  assert.equal(sshKnownHostAddress('[example.com]:2200'), 'example.com:2200');
  assert.equal(sshKnownHostAddress('[::1]'), '[::1]:22');
  assert.equal(sshKnownHostAddress('[::1]:2222'), '[::1]:2222');
});

test('sshKnownHostAddress preserves wildcard, multi-host, and negated patterns', () => {
  assert.equal(sshKnownHostAddress('a.com,b.com'), 'a.com,b.com');
  assert.equal(sshKnownHostAddress('*.example.com'), '*.example.com');
  assert.equal(sshKnownHostAddress('!bad.host'), '!bad.host');
  assert.equal(sshKnownHostAddress(''), '');
});

test('sshKnownHostFingerprintShort truncates long hashes while preserving short ones', () => {
  assert.equal(
    sshKnownHostFingerprintShort('SHA256:abcdefghijklmnop'),
    'SHA256:abcdefghijkl…',
  );
  assert.equal(sshKnownHostFingerprintShort('SHA256:short'), 'SHA256:short');
  assert.equal(sshKnownHostFingerprintShort('0123456789abcdef'), '0123456789ab…');
});
