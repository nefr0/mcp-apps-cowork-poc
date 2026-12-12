export interface AuthInfo {
  sub: string;
  iss: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the auth middleware (T04b) before the data router runs. */
      auth?: AuthInfo;
    }
  }
}
