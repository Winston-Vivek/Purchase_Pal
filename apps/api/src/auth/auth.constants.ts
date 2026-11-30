export const AUTH_COOKIE = 'access_token';

/**
 * A readable companion to AUTH_COOKIE, holding no secret ("1"). The session
 * cookie is httpOnly, so the web app cannot tell whether one exists; this
 * tells it whether asking /auth/me is worthwhile. It grants nothing: the
 * server still checks the real cookie on every request.
 */
export const SESSION_HINT_COOKIE = 'signed_in';
export const IS_PUBLIC = 'isPublic';

/** One message for every failed sign-in — see AuthService.validate. */
export const SIGN_IN_FAILED = 'Email or password is incorrect';
