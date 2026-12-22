const { rateLimit } = require('express-rate-limit');

const limiter = (minutes, limit) => rateLimit({
    windowMs: minutes * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

module.exports = {
    loginLimiter: limiter(15, 10),
    forgotPasswordLimiter: limiter(60, 5),
    resetPasswordLimiter: limiter(15, 10),
};
