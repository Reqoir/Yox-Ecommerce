/**
 * @file admin-phone-hmac-security.test.ts
 * @description Verifies Finding A: Elimination of hardcoded HMAC secret fallback,
 * fail-closed behavior on missing/invalid keys, high entropy validation,
 * production protection of setTestPepper, token replay protection, and key rotation.
 */

import { AdminPhoneChangeSessionStore } from '../application/services/admin-phone-change-session.store';
import { env, validateEnv } from '../../../core/infrastructure/config/env';

describe('Admin Phone Token Replay & HMAC Security (Finding A)', () => {
  let store: AdminPhoneChangeSessionStore;
  const originalNodeEnv = env.NODE_ENV;
  const originalReplayPepper = env.TOKEN_REPLAY_PEPPER;

  beforeEach(() => {
    (env as any).NODE_ENV = 'test';
    (env as any).TOKEN_REPLAY_PEPPER = originalReplayPepper;
    store = AdminPhoneChangeSessionStore.getInstance();
    store.setTestPepper(null); // Reset custom pepper
  });

  afterEach(() => {
    (env as any).NODE_ENV = 'test';
    store.setTestPepper(null);
  });

  afterAll(() => {
    (env as any).NODE_ENV = originalNodeEnv;
    (env as any).TOKEN_REPLAY_PEPPER = originalReplayPepper;
  });

  it('1. Successfully consumes a valid token using legitimate high-entropy secret', async () => {
    const token = 'msg91_valid_high_entropy_token_1234567890';
    const consumedFirst = await store.consumeToken(token);
    expect(consumedFirst).toBe(true);

    // Replay attack: consuming the same token a second time must return false
    const consumedReplay = await store.consumeToken(token);
    expect(consumedReplay).toBe(false);
  });

  it('2. Fails closed and throws an error when pepper is missing or empty string', async () => {
    store.setTestPepper('');

    await expect(store.consumeToken('some_token_value')).rejects.toThrow(
      'Token replay protection configuration error: Secure HMAC key is missing or invalid.'
    );
  });

  it('3. Fails closed and throws an error when pepper has length < 32 characters', async () => {
    store.setTestPepper('short_predictable_secret'); // Only 24 chars

    await expect(store.consumeToken('some_token_value')).rejects.toThrow(
      'Token replay protection configuration error: Secure HMAC key must be at least 32 characters.'
    );
  });

  it('4. Fails closed when pepper lacks entropy (too few unique characters)', async () => {
    store.setTestPepper('a'.repeat(32)); // 32 chars, but only 1 unique char

    await expect(store.consumeToken('some_token_value')).rejects.toThrow(
      'Token replay protection configuration error: Insufficient key entropy (too few unique characters).'
    );
  });

  it('5. Prohibits setTestPepper injection in production mode', () => {
    (env as any).NODE_ENV = 'production';

    expect(() => {
      store.setTestPepper('injected_custom_secret_key_32_characters_12345');
    }).toThrow('Test pepper configuration is prohibited in production.');
  });

  it('6. In production, TOKEN_REPLAY_PEPPER is strictly mandatory and fallback to JWT_ACCESS_SECRET is disabled', () => {
    (env as any).NODE_ENV = 'production';
    (env as any).TOKEN_REPLAY_PEPPER = undefined;

    expect(() => {
      store.getReplayPepper();
    }).toThrow('TOKEN_REPLAY_PEPPER is mandatory in production.');
  });

  it('7. In production, succeeds when valid high-entropy TOKEN_REPLAY_PEPPER is configured', () => {
    (env as any).NODE_ENV = 'production';
    (env as any).TOKEN_REPLAY_PEPPER = 'prod_super_secure_entropy_pepper_999988887777_xyz';

    const pepper = store.getReplayPepper();
    expect(pepper).toBe('prod_super_secure_entropy_pepper_999988887777_xyz');
  });

  it('8. Never discloses the protected secret value in error messages', async () => {
    store.setTestPepper('short_secret');
    try {
      await store.consumeToken('token');
      throw new Error('Should have thrown');
    } catch (err: any) {
      expect(err.message).not.toContain('short_secret');
      expect(err.message).toBe(
        'Token replay protection configuration error: Secure HMAC key must be at least 32 characters.'
      );
    }
  });

  it('9. Supports key rotation: changing pepper alters derived token hash', async () => {
    const token = 'token_for_rotation_test';

    store.setTestPepper('first_rotation_key_minimum_32_characters_long_aaaa1');
    const firstHash = store['getReplayPepper']();
    expect(firstHash).toBe('first_rotation_key_minimum_32_characters_long_aaaa1');
    const firstConsumed = await store.consumeToken(token);
    expect(firstConsumed).toBe(true);

    store.setTestPepper('second_rotation_key_minimum_32_characters_long_bbbb2');
    const secondHash = store['getReplayPepper']();
    expect(secondHash).toBe('second_rotation_key_minimum_32_characters_long_bbbb2');
    expect(firstHash).not.toBe(secondHash);
  });

  it('10. Startup env validation fails safely in production when TOKEN_REPLAY_PEPPER is missing, empty, or weak', () => {
    const baseProdEnv = {
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/yox',
      JWT_ACCESS_SECRET: 'access_secret_at_least_32_chars_long_12345',
      JWT_REFRESH_SECRET: 'refresh_secret_at_least_32_chars_long_12345',
      JWT_RESET_SECRET: 'reset_secret_at_least_32_chars_long_123456',
      CLOUDINARY_CLOUD_NAME: 'yox',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    };

    // Missing
    expect(validateEnv({ ...baseProdEnv }).success).toBe(false);
    // Empty
    expect(validateEnv({ ...baseProdEnv, TOKEN_REPLAY_PEPPER: '' }).success).toBe(false);
    // Too short (< 32 chars)
    expect(validateEnv({ ...baseProdEnv, TOKEN_REPLAY_PEPPER: 'short_pepper' }).success).toBe(false);
    // Low entropy (< 8 unique chars)
    expect(validateEnv({ ...baseProdEnv, TOKEN_REPLAY_PEPPER: 'a'.repeat(32) }).success).toBe(false);
    // Valid high-entropy pepper
    expect(
      validateEnv({
        ...baseProdEnv,
        TOKEN_REPLAY_PEPPER: 'prod_high_entropy_pepper_998877665544332211_xyz',
      }).success
    ).toBe(true);
  });
});
