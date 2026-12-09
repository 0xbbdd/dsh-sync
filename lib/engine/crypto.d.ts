import type { SecretsEnvelope, SecretsPayload } from '../types.js';
export declare function encryptSecrets(payload: SecretsPayload, options: {
    passphrase: string;
    deviceId: string;
    now?: () => Date;
}): Promise<SecretsEnvelope>;
export declare function decryptSecrets(envelope: SecretsEnvelope, options: {
    passphrase: string;
}): Promise<SecretsPayload>;
export declare function describeEnvelope(envelope: SecretsEnvelope | null): {
    stored: boolean;
    createdAt?: string;
    refCount?: number;
    deviceId?: string;
};
