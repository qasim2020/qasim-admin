const mongoose = require('mongoose');

const NewsletterSchema = new mongoose.Schema(
    {
        title: { type: String, required: true },
        subject: { type: String, required: true },
        previewText: { type: String },
        content: { type: String },
        bodyHtml: { type: String },
        status: {
            type: String,
            enum: ['draft', 'sent'],
            default: 'draft',
        },
        sentAt: { type: Date },
        recipientCount: { type: Number },
        // Keeps a sent campaign off the public website
        hidden: { type: Boolean, default: false },
        // Subscribers this campaign has already reached, so a retry skips them.
        deliveredTo: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subscriber' }],
    },
    { timestamps: true }
);

module.exports = mongoose.model('Newsletter', NewsletterSchema);
