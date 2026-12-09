export declare const AWS_SIGNATURE_ALGORITHM = "AWS4-HMAC-SHA256";
export declare const AWS_UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
export interface AwsCredentials {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
}
export interface AwsSignInput {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array | null;
    region: string;
    service: string;
    credentials: AwsCredentials;
    date?: Date;
    includePayloadHashHeader?: boolean;
    payloadHash?: string;
}
export interface AwsSignedRequest {
    headers: Record<string, string>;
    authorization: string;
    amzDate: string;
    payloadHash: string;
    signedHeaders: string;
    canonicalRequest: string;
    stringToSign: string;
    signature: string;
}
export declare function sha256Hex(data: string | Uint8Array): string;
export declare function hmacSha256(key: string | Uint8Array, data: string): Buffer;
export declare function uriEncode(value: string, encodeSlash?: boolean): string;
export declare function amzDateString(date: Date): string;
export declare function amzScopeDate(date: Date): string;
export declare function canonicalUri(pathname: string): string;
export declare function canonicalQueryString(search: string): string;
export declare function signAwsV4(input: AwsSignInput): AwsSignedRequest;
