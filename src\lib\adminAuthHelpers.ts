export type UnauthorizedAdminLoginAction =
  | 'preserve_existing_student_session'
  | 'clear_and_sign_out';

export function isGoogleSignInProvider(signInProvider?: string | null): boolean {
  return typeof signInProvider === 'string' && signInProvider.trim() === 'google.com';
}

export function resolveUnauthorizedAdminLoginSessionAction(params: {
  hadExistingStudentSession: boolean;
  previousUserUid?: string | null;
  attemptedUserUid?: string | null;
  ownerAdminUid?: string | null;
  previousSignInProvider?: string | null;
  attemptedSignInProvider?: string | null;
}): UnauthorizedAdminLoginAction {
  const {
    hadExistingStudentSession,
    previousUserUid,
    attemptedUserUid,
    ownerAdminUid,
    previousSignInProvider,
    attemptedSignInProvider
  } = params;
  const prevUid = typeof previousUserUid === 'string' ? previousUserUid.trim() : '';
  const nextUid = typeof attemptedUserUid === 'string' ? attemptedUserUid.trim() : '';
  const ownerUid = typeof ownerAdminUid === 'string' ? ownerAdminUid.trim() : '';

  // Never preserve a rejected attempt targeting the Owner Admin UID
  if (ownerUid && nextUid && nextUid === ownerUid) {
    return 'clear_and_sign_out';
  }

  // If the Firebase session provider changed during the /admin-login popup attempt, clear cleanly
  const prevProv = typeof previousSignInProvider === 'string' ? previousSignInProvider.trim() : '';
  const nextProv = typeof attemptedSignInProvider === 'string' ? attemptedSignInProvider.trim() : '';
  if (prevProv && nextProv && prevProv !== nextProv) {
    return 'clear_and_sign_out';
  }

  if (hadExistingStudentSession && prevUid && nextUid && prevUid === nextUid) {
    return 'preserve_existing_student_session';
  }

  return 'clear_and_sign_out';
}
