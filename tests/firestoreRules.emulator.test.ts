import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  OWNER_ADMIN_UID,
  OWNER_ADMIN_EMAIL,
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIREBASE_DATABASE_ID
} from '../server/services/firestoreBackend.ts';

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST?.trim() || '';
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID?.trim() || EXPECTED_FIREBASE_PROJECT_ID;
const DATABASE_ID = process.env.FIREBASE_DATABASE_ID?.trim() || EXPECTED_FIREBASE_DATABASE_ID;

function toBase64Url(obj: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function makeEmulatorJwt(claims: {
  uid: string;
  email: string;
  email_verified: boolean;
  sign_in_provider?: string;
}): string {
  const header = toBase64Url({ alg: 'none', typ: 'JWT' });
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = toBase64Url({
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    auth_time: nowSec,
    user_id: claims.uid,
    sub: claims.uid,
    iat: nowSec,
    exp: nowSec + 3600,
    email: claims.email,
    email_verified: claims.email_verified,
    firebase: { sign_in_provider: claims.sign_in_provider ?? 'password' }
  });
  return `${header}.${payload}.`;
}

function docBaseUrl(): string {
  return `http://${EMULATOR_HOST}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;
}

async function seedWithAdmin(collectionPath: string, docId: string, fields: Record<string, unknown>) {
  const res = await fetch(`${docBaseUrl()}/${collectionPath}?documentId=${encodeURIComponent(docId)}`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer owner',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields })
  });
  if (res.status === 409) {
    const patchRes = await fetch(`${docBaseUrl()}/${collectionPath}/${encodeURIComponent(docId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields })
    });
    assert.ok(patchRes.ok, `Admin seed patch failed for ${collectionPath}/${docId}: ${patchRes.status}`);
    return;
  }
  assert.ok(res.ok, `Admin seed create failed for ${collectionPath}/${docId}: ${res.status}`);
}

async function fsRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  urlPath: string,
  token?: string,
  body?: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${docBaseUrl()}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

describe(
  'Firestore Security Rules Emulator Verification Suite',
  { skip: EMULATOR_HOST ? false : 'FIRESTORE_EMULATOR_HOST not active (requires Java runtime + firebase emulators:exec)' },
  () => {
    const studentAToken = makeEmulatorJwt({
      uid: 'emu_student_a',
      email: 'emu.student.a@example.com',
      email_verified: true
    });
    const studentBToken = makeEmulatorJwt({
      uid: 'emu_student_b',
      email: 'emu.student.b@example.com',
      email_verified: true
    });
    const unverifiedToken = makeEmulatorJwt({
      uid: 'emu_unverified',
      email: 'unverified@example.com',
      email_verified: false
    });
    const ownerToken = makeEmulatorJwt({
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      sign_in_provider: 'google.com'
    });
    const ownerPasswordToken = makeEmulatorJwt({
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      sign_in_provider: 'password'
    });

    test('Setup rules and seed fixtures in named emulator database', async () => {
      const rulesSource = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
      const loadRes = await fetch(
        `http://${EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}:securityRules`,
        {
          method: 'PUT',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rulesSource }] } })
        }
      );
      assert.ok(loadRes.ok, `Expected rules load on emulator to succeed, got ${loadRes.status}`);

      await seedWithAdmin('paymentRequests', 'trx_EMU001', {
        userId: { stringValue: 'emu_student_a' },
        status: { stringValue: 'pending' },
        amount: { integerValue: '300' }
      });
      await seedWithAdmin('subscriptions', 'sub_emu_a', {
        userId: { stringValue: 'emu_student_a' },
        status: { stringValue: 'active' }
      });
      await seedWithAdmin('sessions', 'sess_emu_a', {
        userId: { stringValue: 'emu_student_a' },
        status: { stringValue: 'active' }
      });
      await seedWithAdmin('userSessions', 'emu_student_a', {
        activeSessionId: { stringValue: 'sess_emu_a' }
      });
      await seedWithAdmin('questions', 'q_emu_1', {
        questionBn: { stringValue: 'দণ্ডবিধি কত সালে প্রণীত হয়?' },
        subjectId: { stringValue: 'sub_penal_code' }
      });
      await seedWithAdmin('questionKeys', 'q_emu_1', {
        correctOptionIndex: { integerValue: '1' },
        explanationBn: { stringValue: '১৮৬০ সালে প্রণীত হয়।' }
      });
      await seedWithAdmin('config', 'examDate', {
        examTitleEn: { stringValue: 'Bar Council MCQ Exam' },
        examPassPrice: { integerValue: '650' }
      });
      await seedWithAdmin('config', 'paymentSettings', {
        bkashNumber: { stringValue: '01712607777' },
        nagadNumber: { stringValue: '01712607777' }
      });
      await seedWithAdmin('config', 'supportSettings', {
        whatsappNumber: { stringValue: '+8801671819027' }
      });
      await seedWithAdmin('config', 'questionBankVersion', {
        version: { integerValue: '1' },
        versionToken: { stringValue: 'v_emu_secret_1' }
      });
      await seedWithAdmin('config', 'previousYearQuestionBankVersion', {
        version: { integerValue: '1' },
        versionToken: { stringValue: 'pyq_emu_secret_1' }
      });
      await seedWithAdmin('config', 'internalMetadata', {
        note: { stringValue: 'owner-only internal config' }
      });
      await seedWithAdmin('leaderboard', 'lead_emu_student_a_exam_1', {
        id: { stringValue: 'lead_emu_student_a_exam_1' },
        userId: { stringValue: 'emu_student_a' },
        studentName: { stringValue: 'Student A' },
        examId: { stringValue: 'exam_model_test_01' },
        score: { integerValue: '85' }
      });
      await seedWithAdmin('notices', 'notice_emu_1', {
        id: { stringValue: 'notice_emu_1' },
        titleBn: { stringValue: 'জরুরি বিজ্ঞপ্তি' },
        titleEn: { stringValue: 'Urgent Notice' },
        status: { stringValue: 'published' }
      });
      await seedWithAdmin('pushTokens', 'tok_emu_1', {
        userId: { stringValue: 'emu_student_a' },
        token: { stringValue: 'fcm_token_emu_sample' }
      });
    });

    test('Student profile create/update enforces verified email and blocks role/subscription escalation', async () => {
      const unverifiedCreate = await fsRequest('POST', '/users?documentId=emu_unverified', unverifiedToken, {
        fields: {
          uid: { stringValue: 'emu_unverified' },
          name: { stringValue: 'Unverified' },
          role: { stringValue: 'student' },
          subscriptionStatus: { stringValue: 'free' },
          createdAt: { stringValue: new Date().toISOString() }
        }
      });
      assert.equal(unverifiedCreate.status, 403);

      const forgedRoleCreate = await fsRequest('POST', '/users?documentId=emu_student_a', studentAToken, {
        fields: {
          uid: { stringValue: 'emu_student_a' },
          name: { stringValue: 'Student A' },
          role: { stringValue: 'admin' },
          subscriptionStatus: { stringValue: 'free' },
          createdAt: { stringValue: new Date().toISOString() }
        }
      });
      assert.equal(forgedRoleCreate.status, 403);

      const validCreate = await fsRequest('POST', '/users?documentId=emu_student_a', studentAToken, {
        fields: {
          uid: { stringValue: 'emu_student_a' },
          name: { stringValue: 'Student A' },
          email: { stringValue: 'emu.student.a@example.com' },
          role: { stringValue: 'student' },
          subscriptionStatus: { stringValue: 'free' },
          createdAt: { stringValue: new Date().toISOString() }
        }
      });
      assert.equal(validCreate.status, 200);

      const safeUpdate = await fsRequest(
        'PATCH',
        '/users/emu_student_a?updateMask.fieldPaths=name',
        studentAToken,
        { fields: { name: { stringValue: 'Student Alpha Updated' } } }
      );
      assert.equal(safeUpdate.status, 200);

      const proEscalateUpdate = await fsRequest(
        'PATCH',
        '/users/emu_student_a?updateMask.fieldPaths=subscriptionStatus',
        studentAToken,
        { fields: { subscriptionStatus: { stringValue: 'pro' } } }
      );
      assert.equal(proEscalateUpdate.status, 403);
    });

    test('Client writes to paymentRequests and client access to subscriptions/sessions/questions/questionKeys are denied', async () => {
      const studentPayWrite = await fsRequest('POST', '/paymentRequests?documentId=trx_FORGED', studentAToken, {
        fields: { userId: { stringValue: 'emu_student_a' }, amount: { integerValue: '1' } }
      });
      assert.equal(studentPayWrite.status, 403);

      const crossReadPay = await fsRequest('GET', '/paymentRequests/trx_EMU001', studentBToken);
      assert.equal(crossReadPay.status, 403);

      const studentSubWrite = await fsRequest('POST', '/subscriptions?documentId=sub_forged', studentAToken, {
        fields: { userId: { stringValue: 'emu_student_a' }, status: { stringValue: 'active' } }
      });
      assert.equal(studentSubWrite.status, 403);

      const studentReadSession = await fsRequest('GET', '/sessions/sess_emu_a', studentAToken);
      assert.equal(studentReadSession.status, 403);

      const studentReadUserSession = await fsRequest('GET', '/userSessions/emu_student_a', studentAToken);
      assert.equal(studentReadUserSession.status, 403);

      const studentReadQuestion = await fsRequest('GET', '/questions/q_emu_1', studentAToken);
      assert.equal(studentReadQuestion.status, 403);

      const studentReadQuestionKey = await fsRequest('GET', '/questionKeys/q_emu_1', studentAToken);
      assert.equal(studentReadQuestionKey.status, 403);
    });

    test('Config reads allow anonymous get ONLY for examDate/paymentSettings/supportSettings, deny list & internal config docs, and allow Owner full access', async () => {
      // Anonymous GET allowed ONLY on explicitly approved public config documents
      for (const publicId of ['examDate', 'paymentSettings', 'supportSettings']) {
        const res = await fsRequest('GET', `/config/${publicId}`);
        assert.equal(res.status, 200, `Expected anonymous GET /config/${publicId} to succeed`);
      }

      // Anonymous GET denied on internal config docs
      for (const internalId of ['questionBankVersion', 'previousYearQuestionBankVersion', 'internalMetadata']) {
        const res = await fsRequest('GET', `/config/${internalId}`);
        assert.equal(res.status, 403, `Expected anonymous GET /config/${internalId} to be denied`);
      }

      // Anonymous and non-owner LIST /config denied
      const anonList = await fsRequest('GET', '/config');
      assert.equal(anonList.status, 403);

      const studentList = await fsRequest('GET', '/config', studentAToken);
      assert.equal(studentList.status, 403);

      const studentInternalGet = await fsRequest('GET', '/config/questionBankVersion', studentAToken);
      assert.equal(studentInternalGet.status, 403);

      const studentPyqInternalGet = await fsRequest('GET', '/config/previousYearQuestionBankVersion', studentAToken);
      assert.equal(studentPyqInternalGet.status, 403);

      // Non-owner writes to config denied
      const studentWriteConfig = await fsRequest('PATCH', '/config/examDate?updateMask.fieldPaths=examPassPrice', studentAToken, {
        fields: { examPassPrice: { integerValue: '1' } }
      });
      assert.equal(studentWriteConfig.status, 403);

      // Password-provider owner token denied
      const pwOwnerList = await fsRequest('GET', '/config', ownerPasswordToken);
      assert.equal(pwOwnerList.status, 403);

      // Verified Google Owner retains full list, get, and write access on /config
      const ownerList = await fsRequest('GET', '/config', ownerToken);
      assert.equal(ownerList.status, 200);

      const ownerQbVer = await fsRequest('GET', '/config/questionBankVersion', ownerToken);
      assert.equal(ownerQbVer.status, 200);

      const ownerPyqVer = await fsRequest('GET', '/config/previousYearQuestionBankVersion', ownerToken);
      assert.equal(ownerPyqVer.status, 200);

      const ownerWriteVer = await fsRequest(
        'PATCH',
        '/config/questionBankVersion?updateMask.fieldPaths=versionToken',
        ownerToken,
        { fields: { versionToken: { stringValue: 'v_emu_owner_updated' } } }
      );
      assert.equal(ownerWriteVer.status, 200);
    });

    test('Leaderboard direct Firestore reads and writes are Owner-only while protecting userId', async () => {
      const anonGet = await fsRequest('GET', '/leaderboard/lead_emu_student_a_exam_1');
      assert.equal(anonGet.status, 403);

      const anonList = await fsRequest('GET', '/leaderboard');
      assert.equal(anonList.status, 403);

      const studentGet = await fsRequest('GET', '/leaderboard/lead_emu_student_a_exam_1', studentAToken);
      assert.equal(studentGet.status, 403);

      const studentList = await fsRequest('GET', '/leaderboard', studentAToken);
      assert.equal(studentList.status, 403);

      const studentWrite = await fsRequest('POST', '/leaderboard?documentId=lead_forged', studentAToken, {
        fields: { userId: { stringValue: 'emu_student_a' }, score: { integerValue: '100' } }
      });
      assert.equal(studentWrite.status, 403);

      const pwOwnerList = await fsRequest('GET', '/leaderboard', ownerPasswordToken);
      assert.equal(pwOwnerList.status, 403);

      const ownerGet = await fsRequest('GET', '/leaderboard/lead_emu_student_a_exam_1', ownerToken);
      assert.equal(ownerGet.status, 200);

      const ownerList = await fsRequest('GET', '/leaderboard', ownerToken);
      assert.equal(ownerList.status, 200);

      const ownerWrite = await fsRequest(
        'PATCH',
        '/leaderboard/lead_emu_student_a_exam_1?updateMask.fieldPaths=score',
        ownerToken,
        { fields: { score: { integerValue: '90' } } }
      );
      assert.equal(ownerWrite.status, 200);
    });

    test('Verified Owner Admin retains authorized access to questions, questionKeys, and subscriptions only with google.com provider', async () => {
      const ownerReadKey = await fsRequest('GET', '/questionKeys/q_emu_1', ownerToken);
      assert.equal(ownerReadKey.status, 200);

      const ownerReadQ = await fsRequest('GET', '/questions/q_emu_1', ownerToken);
      assert.equal(ownerReadQ.status, 200);

      const ownerReadSub = await fsRequest('GET', '/subscriptions/sub_emu_a', ownerToken);
      assert.equal(ownerReadSub.status, 200);

      const pwOwnerReadKey = await fsRequest('GET', '/questionKeys/q_emu_1', ownerPasswordToken);
      assert.equal(pwOwnerReadKey.status, 403);

      const pwOwnerReadSub = await fsRequest('GET', '/subscriptions/sub_emu_a', ownerPasswordToken);
      assert.equal(pwOwnerReadSub.status, 403);
    });

    test('Notices are Owner-only in Firestore and pushTokens deny all client reads/writes', async () => {
      assert.equal((await fsRequest('GET', '/notices/notice_emu_1')).status, 403);
      assert.equal((await fsRequest('GET', '/notices/notice_emu_1', studentAToken)).status, 403);
      assert.equal((await fsRequest('GET', '/notices/notice_emu_1', ownerPasswordToken)).status, 403);
      assert.equal(
        (
          await fsRequest('POST', '/notices?documentId=notice_forged', studentAToken, {
            fields: { titleEn: { stringValue: 'Forged Notice' } }
          })
        ).status,
        403
      );

      assert.equal((await fsRequest('GET', '/notices/notice_emu_1', ownerToken)).status, 200);
      assert.equal(
        (
          await fsRequest('PATCH', '/notices/notice_emu_1?updateMask.fieldPaths=titleEn', ownerToken, {
            fields: { titleEn: { stringValue: 'Urgent Notice Updated' } }
          })
        ).status,
        200
      );

      assert.equal((await fsRequest('GET', '/pushTokens/tok_emu_1')).status, 403);
      assert.equal((await fsRequest('GET', '/pushTokens/tok_emu_1', studentAToken)).status, 403);
      assert.equal((await fsRequest('GET', '/pushTokens/tok_emu_1', ownerToken)).status, 403);
      assert.equal(
        (
          await fsRequest('POST', '/pushTokens?documentId=tok_forged', ownerToken, {
            fields: { userId: { stringValue: 'emu_student_a' }, token: { stringValue: 'x' } }
          })
        ).status,
        403
      );
    });
    test('Protected study content is readable only via the authorized API or Owner', async () => {
      for (const collection of ['studyMaterials', 'draftingItems', 'problemSolutions']) {
        const id = 'protected_content_fixture';
        await seedWithAdmin(collection, id, {
          published: { booleanValue: true },
          approvedByAdmin: { booleanValue: true },
          subjectId: { stringValue: 'sub_crpc' }
        });
        assert.equal((await fsRequest('GET', `/${collection}/${id}`)).status, 403);
        assert.equal((await fsRequest('GET', `/${collection}/${id}`, studentAToken)).status, 403);
        assert.equal((await fsRequest('GET', `/${collection}/${id}`, ownerToken)).status, 200);
      }
    });

    test('Legacy Verification collections remain inaccessible to anonymous users, students, and Owner Admin', async () => {
      const legacyCollections = [
        'verificationConfigs',
        'verificationParticipants',
        'verificationAttempts',
        'verificationPromoGrants'
      ] as const;

      for (const collection of legacyCollections) {
        const documentId = `legacy_denied_${collection}`;
        await seedWithAdmin(collection, documentId, {
          userId: { stringValue: 'emu_student_a' },
          status: { stringValue: 'legacy_fixture' }
        });

        assert.equal((await fsRequest('GET', `/${collection}/${documentId}`)).status, 403);
        assert.equal((await fsRequest('GET', `/${collection}/${documentId}`, studentAToken)).status, 403);
        assert.equal((await fsRequest('GET', `/${collection}/${documentId}`, ownerToken)).status, 403);

        const createBody = {
          fields: {
            userId: { stringValue: 'emu_student_a' },
            status: { stringValue: 'forged' }
          }
        };
        assert.equal(
          (await fsRequest('POST', `/${collection}?documentId=forged_${collection}`, studentAToken, createBody)).status,
          403
        );
        assert.equal(
          (await fsRequest('POST', `/${collection}?documentId=owner_forged_${collection}`, ownerToken, createBody)).status,
          403
        );

        assert.equal(
          (await fsRequest('PATCH', `/${collection}/${documentId}?updateMask.fieldPaths=status`, ownerToken, {
            fields: { status: { stringValue: 'modified' } }
          })).status,
          403
        );
        assert.equal((await fsRequest('DELETE', `/${collection}/${documentId}`, ownerToken)).status, 403);
      }
    });

  }
);
