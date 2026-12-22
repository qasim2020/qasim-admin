const crypto = require('crypto');
const { Resend } = require('resend');

let _resend = null;

// Where replies go, when the sender address has no inbox
const replyTo = () => (process.env.REPLY_TO_EMAIL ? { replyTo: process.env.REPLY_TO_EMAIL } : {});

function getClient() {
    if (!_resend) {
        _resend = new Resend(process.env.RESEND_API_KEY);
    }
    return _resend;
}

/**
 * Send an email via Resend.
 * @param {object} options
 * @param {string|string[]} options.to      - Recipient address(es)
 * @param {string}          options.subject - Email subject line
 * @param {string}          options.html    - HTML body
 * @param {string}          [options.text]  - Optional plain-text fallback
 * @returns {Promise<object>} Resend API response
 */
async function sendEmail({ to, subject, html, text }) {
    const client = getClient();
    const { data, error } = await client.emails.send({
        from: process.env.RESEND_FROM_EMAIL,
        ...replyTo(),
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        ...(text ? { text } : {}),
    });

    if (error) {
        throw new Error(`Resend error: ${error.message}`);
    }

    return data;
}

/**
 * Send many individually-addressed emails via Resend's batch API.
 * Automatically chunks into groups of 100 (Resend's per-call limit).
 * @param {Array<{to:string|string[], subject:string, html:string, text?:string}>} messages
 * @param {object}   [options]
 * @param {string}   [options.idempotencyPrefix] - Makes retrying an identical chunk safe:
 *                   Resend won't deliver it twice within 24 hours.
 * @param {Function} [options.onChunkSent] - Awaited with (startIndex, count) after each accepted chunk
 * @returns {Promise<{sent:number, failed:number, error:string|null}>} error is the last failure reason
 */
async function sendBatch(messages, { idempotencyPrefix, onChunkSent } = {}) {
    const client = getClient();
    const from = process.env.RESEND_FROM_EMAIL;
    let sent = 0;
    let failed = 0;
    let lastError = null;

    for (let i = 0; i < messages.length; i += 100) {
        const chunk = messages.slice(i, i + 100).map((m) => ({
            from,
            ...replyTo(),
            to: Array.isArray(m.to) ? m.to : [m.to],
            subject: m.subject,
            html: m.html,
            ...(m.text ? { text: m.text } : {}),
        }));

        const options = idempotencyPrefix
            ? { idempotencyKey: `${idempotencyPrefix}-${crypto.createHash('sha256').update(JSON.stringify(chunk)).digest('hex')}` }
            : undefined;

        let error;
        try {
            ({ error } = await client.batch.send(chunk, options));
        } catch (err) {
            error = err;
        }

        if (error) {
            failed += chunk.length;
            lastError = error.message;
            console.warn(`Resend batch error: ${error.message}`);
            continue;
        }

        sent += chunk.length;
        if (onChunkSent) await onChunkSent(i, chunk.length);
    }

    return { sent, failed, error: lastError };
}

module.exports = { getClient, sendEmail, sendBatch };
