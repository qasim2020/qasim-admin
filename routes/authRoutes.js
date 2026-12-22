const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { loginLimiter, forgotPasswordLimiter, resetPasswordLimiter } = require('../modules/rateLimit');

router.get('/login', authController.renderLoginPage);
router.post('/login', loginLimiter, authController.login);

router.get('/forgot-password', authController.renderForgotPasswordPage);
router.post('/forgot-password', forgotPasswordLimiter, authController.forgotPassword);

router.get('/reset-password', authController.renderResetPasswordPage);
router.post('/reset-password', resetPasswordLimiter, authController.resetPassword);

router.get('/logout', authController.logout);

module.exports = router;