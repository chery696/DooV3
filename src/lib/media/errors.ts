/**
 * The one error type for the media routes.
 *
 * It lives in its own module so the admin guard does not have to import the
 * upload server (disk, database and streams) just to throw an error.
 */
export class MediaError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "MediaError";
  }
}
