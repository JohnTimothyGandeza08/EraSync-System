
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';
import { randomInt, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';

const RESEND_SECONDS = 30;

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Use POST.' });
    }

    try {
        if (!getApps().length) {
            initializeApp({
                credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))
            });
        }

        const token = await getAuth()
            .verifyIdToken(
                (req.headers.authorization || '').replace(/^Bearer /, ''),
                true
            )
            .catch(() => null);

        if (
            !token ||
            !token.email_verified ||
            !/^[^@]+@neu\.edu\.ph$/i.test(token.email || '') ||
            token.firebase.sign_in_provider !== 'google.com'
        ) {
            return res.status(401).json({
                error: 'School Google login required.'
            });
        }

        const db = getFirestore();
        const profile = db.doc(`users/${token.uid}`);
        const ref = db.doc(`otpSessions/${token.uid}`);
        const { action, code } = req.body || {};

        // Register and approve invited users.
        if (action === 'register') {
            const invitation = db.doc(
                `allowedUsers/${token.email.toLowerCase()}`
            );

            const account = await db.runTransaction(async tx => {
                const existing = await tx.get(profile);
                const p = existing.data();

                if (p?.approved === true) {


                    return {
                        approved: true,
                        role: p.role
                    };
                }

                const inviteSnapshot = await tx.get(invitation);
                const invite = inviteSnapshot.data();


                const approved =
                    invite?.approved === true &&
                    ['user', 'admin'].includes(invite.role);

                const role = approved ? invite.role : 'user';

                if (existing.exists) {
                    if (approved) {
                        tx.update(profile, {
                            approved: true,
                            role
                        });
                    }

                    return {
                        approved,
                        role: approved ? role : p.role
                    };
                }

                tx.create(profile, {
                    email: token.email,
                    displayName: token.name || '',
                    role,
                    approved,
                    createdAt: FieldValue.serverTimestamp(),
                    lastLogin: FieldValue.serverTimestamp()
                });

                return { approved, role };
            });

            return res.json(account);
        }

        const now = Date.now();
        const secret = process.env.OTP_SECRET;

        if (!secret || secret.length < 32) {
            throw new Error('Missing OTP secret');
        }

        const hash = (id, value) =>
            createHmac('sha256', secret)
                .update(`${token.uid}:${token.auth_time}:${id}:${value}`)
                .digest('hex');

        const valid = s =>
            s?.authTime === token.auth_time &&
            s.verifiedUntil?.toMillis() > now;

        const otp = String(randomInt(0, 1000000)).padStart(6, '0');
        const id = randomUUID();

        const result = await db.runTransaction(async tx => {
            const p = (await tx.get(profile)).data();
            const s = (await tx.get(ref)).data() || {};

            // Cancel the current verification session.
            if (action === 'cancel') {
                if (s.authTime === token.auth_time) {
                    tx.set(ref, {
                        verifiedUntil: Timestamp.fromMillis(0),
                        digest: null,
                        expires: 0
                    }, { merge: true });
                }

                return { ok: true };
            }

            // Only approved accounts can request OTP.
            if (!p?.approved || !['user', 'admin'].includes(p.role)) {
                return {
                    status: 403,
                    error: 'Account not approved.'
                };
            }

            if (action === 'status') {
                return {
                    verified: valid(s),
                    role: p.role
                };
            }

            // Keep failed attempts across resends and logins.
            const windowActive =
                Number.isFinite(s.attemptWindowStart) &&
                now - s.attemptWindowStart < 15 * 60000;

            const failedAttempts =
                windowActive ? (s.failedAttempts || 0) : 0;

            const attemptWindowStart =
                windowActive && failedAttempts > 0
                    ? s.attemptWindowStart
                    : now;

            if (
                (action === 'send' || action === 'verify') &&
                !valid(s) &&
                failedAttempts >= 5
            ) {
                const minutes = Math.max(
                    1,
                    Math.ceil(
                        (attemptWindowStart + 15 * 60000 - now) / 60000
                    )
                );

                return {
                    status: 429,
                    error: `Too many incorrect attempts. Try again in ${minutes} minute(s).`
                };
            }

            // Generate and send OTP.
            if (action === 'send') {
                if (valid(s)) {
                    return {
                        verified: true,
                        role: p.role
                    };
                }

                if (
                    s.lastSent &&
                    now - s.lastSent < RESEND_SECONDS * 1000
                ) {
                    const retryAfter = Math.ceil(
                        (s.lastSent + RESEND_SECONDS * 1000 - now) / 1000
                    );

                    return {
                        status: 429,
                        error: `Wait ${retryAfter} seconds before requesting another code.`,
                        retryAfter
                    };
                }

                const day = new Date(now).toISOString().slice(0, 10);
                const count = s.day === day ? s.count : 0;

                const quota = db.doc('otpLimits/global');
                const q = (await tx.get(quota)).data() || {};
                const total = q.day === day ? q.count : 0;

                if (count >= 10 || total >= 100) {
                    return {
                        status: 429,
                        error: 'Daily email limit reached.'
                    };
                }

                tx.set(quota, {
                    day,
                    count: total + 1
                });

                tx.set(ref, {
                    authTime: token.auth_time,
                    id,
                    digest: hash(id, otp),
                    expires: now + 300000,
                    attempts: 0,
                    failedAttempts,
                    attemptWindowStart,
                    lastSent: now,
                    day,
                    count: count + 1,
                    verifiedUntil: Timestamp.fromMillis(0)
                });

                return { send: true };
            }

            // Verify the submitted OTP.
            if (action === 'verify') {
                if (valid(s)) {
                    return {
                        status: 409,
                        error: 'Already verified.'
                    };
                }

                if (
                    s.authTime !== token.auth_time ||
                    !s.digest ||
                    s.expires <= now ||
                    s.attempts >= 5
                ) {
                    return {
                        status: 400,
                        error: 'Code expired or attempts exhausted. Request a new code.'
                    };
                }

                if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
                    return {
                        status: 400,
                        error: 'Enter six digits.'
                    };
                }

                if (
                    !timingSafeEqual(
                        Buffer.from(s.digest, 'hex'),
                        Buffer.from(hash(s.id, code), 'hex')
                    )
                ) {
                    tx.update(ref, {
                        attempts: s.attempts + 1,
                        failedAttempts: failedAttempts + 1,
                        attemptWindowStart
                    });

                    return {
                        status: 400,
                        error: 'Incorrect code.'
                    };
                }

                tx.update(ref, {
                    digest: null,
                    expires: 0,
                    verifiedUntil: Timestamp.fromMillis(now + 8 * 3600000)
                });

                tx.update(profile, {
                    lastLogin: FieldValue.serverTimestamp()
                });

                return {
                    verified: true,
                    role: p.role
                };
            }

            return {
                status: 400,
                error: 'Invalid action.'
            };
        });

        // Deliver the verification email.
        if (result.send) {
            try {
                await nodemailer.createTransport({
                    host: 'smtp.gmail.com',
                    port: 465,
                    secure: true,
                    auth: {
                        user: process.env.SMTP_EMAIL,
                        pass: process.env.SMTP_APP_PASSWORD
                    },
                    connectionTimeout: 10000,
                    socketTimeout: 15000
                }).sendMail({
                    from: `ERASync <${process.env.SMTP_EMAIL}>`,
                    to: token.email,
                    subject: 'ERASync verification code',
                    text: `Your ERASync verification code is ${otp}. It expires in 5 minutes. Do not share this code.`
                });

            } catch (_) {
                await db.runTransaction(async tx => {
                    const s = (await tx.get(ref)).data();

                    if (s?.id === id) {
                        tx.update(ref, {
                            digest: null,
                            expires: 0
                        });
                    }
                });

                return res.status(502).json({
                    error: 'Email delivery failed. Try again in 30 seconds.'
                });
            }

            return res.json({
                ok: true,
                retryAfter: RESEND_SECONDS
            });
        }

        return res.status(result.status || 200).json(result);

    } catch (_) {
        return res.status(500).json({
            error: 'Verification service unavailable. Contact the administrator.'
        });
    }
}
