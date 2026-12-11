/**
 * The identity of the HTTPS servers the tests start: a certificate for
 * localhost and 127.0.0.1 signed by nobody but itself, which is what makes a
 * client that checks certificates refuse it. The key protects nothing, and is
 * here so the tests need no openssl. Valid until 2126.
 */
export const key = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg2kj5CRiO2hW8BoPV
BD1wRmZK63k34zhrlSIgqAGPL5ahRANCAARSH100Ng48Si6KiDxSE9lMfnPXjJjx
y5MVIOiETYgyRGkTgXCC6gyYgQjWl4Puz9t1SCY0ZuGHP3eJsWdjkPFI
-----END PRIVATE KEY-----
`;

export const cert = `-----BEGIN CERTIFICATE-----
MIIBeTCCASCgAwIBAgIUK1FFvVtwo8zh0XY1lSNc8ItBbvIwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIxMTIzNDQxOFoYDzIxMjYxMTE3
MjM0NDE4WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAARSH100Ng48Si6KiDxSE9lMfnPXjJjxy5MVIOiETYgyRGkTgXCC6gyY
gQjWl4Puz9t1SCY0ZuGHP3eJsWdjkPFIo04wTDAdBgNVHQ4EFgQUB8JmnZyo1ivx
cqWkqJItEqXNTnwwDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzARgglsb2NhbGhv
c3SHBH8AAAEwCgYIKoZIzj0EAwIDRwAwRAIgc6VC9kvnyhPwqP4c4GXpYDUO+p8u
fqF2jGOUEmSa86ACIEMwCZj0xE10vf7xQ9Wss/iMgqG2ATflIDcerq2rE3Bn
-----END CERTIFICATE-----
`;
