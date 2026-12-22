const Blog = require('../models/Blog');
const Project = require('../models/Project');
const Tag = require('../models/Tag');
const Category = require('../models/Category');
const Subscriber = require('../models/Subscriber');
const Newsletter = require('../models/Newsletter');
const WorkExperience = require('../models/WorkExperience');
const Skill = require('../models/Skill');
const SiteSettings = require('../models/SiteSettings');
const Testimonial = require('../models/Testimonial');
const { sendEmail, sendBatch } = require('../config/resend');

// ─── Shared helpers ────────────────────────────────────────────────────────────

const rd = (req, extra = {}) => ({
    userId: req.session.userId,
    userName: req.session.name,
    sidebarCollapsed: req.session.sidebarCollapsed || false,
    currentPath: req.path,
    ...extra,
});

function slugify(str) {
    return (str || '').toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function errResponse(res, err) {
    const message = err.code === 11000
        ? 'A record with that value already exists (duplicate key).'
        : err.message;
    return res.status(400).json({ error: message });
}

// ─── Blog ─────────────────────────────────────────────────────────────────────

exports.uploadImage = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ uploaded: 0, error: { message: 'No file uploaded' } });
        // CKEditor 4 uploadimage plugin expects: { uploaded: 1, fileName, url }
        res.json({ uploaded: 1, fileName: req.file.filename || req.file.originalname, url: req.file.path, publicId: req.file.filename });
    } catch (err) {
        console.error('Image upload error:', err);
        res.status(500).json({ error: { message: err.message || 'Upload failed' } });
    }
};

exports.deleteImage = async (req, res) => {
    try {
        const { publicId } = req.body;
        if (!publicId) return res.status(400).json({ error: 'publicId required' });
        const { cloudinary } = require('../config/cloudinary');
        await cloudinary.uploader.destroy(publicId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getBlogPage = async (req, res) => {
    try {
        const LIMIT = 12;
        const page  = Math.max(1, parseInt(req.query.page) || 1);
        const q     = (req.query.q || '').trim();
        const filter = q ? { title: { $regex: q, $options: 'i' } } : {};
        const skip  = (page - 1) * LIMIT;

        const [items, total, tags, categories] = await Promise.all([
            Blog.find(filter)
                .populate('author', 'name')
                .populate('tags', 'name')
                .populate('categories', 'name')
                .sort({ status: 1, publishedAt: -1, createdAt: -1 })
                .skip(skip)
                .limit(LIMIT)
                .lean(),
            Blog.countDocuments(filter),
            Tag.find().sort({ name: 1 }).lean(),
            Category.find().sort({ name: 1 }).lean(),
        ]);

        const totalPages = Math.max(1, Math.ceil(total / LIMIT));

        // Build compact page-window: [1, null, p-1, p, p+1, null, last]
        function buildPages(cur, last) {
            if (last <= 7) return Array.from({ length: last }, (_, i) => ({ num: i + 1, active: i + 1 === cur }));
            const pages = [];
            const add = (n) => pages.push(n === null ? { num: null, ellipsis: true } : { num: n, active: n === cur });
            add(1);
            if (cur > 3) add(null);
            for (let i = Math.max(2, cur - 1); i <= Math.min(last - 1, cur + 1); i++) add(i);
            if (cur < last - 2) add(null);
            add(last);
            return pages;
        }

        res.render('cms/blog', rd(req, {
            items,
            tags,
            categories,
            pagination: {
                page, totalPages, total, q,
                hasPrev: page > 1,
                hasNext: page < totalPages,
                prevPage: page - 1,
                nextPage: page + 1,
                from: total ? skip + 1 : 0,
                to: Math.min(skip + LIMIT, total),
                pages: buildPages(page, totalPages),
            },
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createBlog = async (req, res) => {
    try {
        const data = { ...req.body, author: req.session.userId };
        if (!data.slug) data.slug = slugify(data.title);
        if (data.status === 'published' && !data.publishedAt) data.publishedAt = new Date();
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        const item = await Blog.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getBlogEditor = async (req, res) => {
    try {
        const item = await Blog.findById(req.params.id).lean();
        if (!item) return res.status(404).render('error', { layout: 'auth', heading: '404', error: 'Post not found' });
        res.render('cms/blog-editor', { layout: false, item, title: item.title });
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.getBlogView = async (req, res) => {
    try {
        const item = await Blog.findById(req.params.id)
            .populate('tags', 'name')
            .populate('categories', 'name')
            .populate('author', 'name')
            .lean();
        if (!item) return res.status(404).render('error', { layout: 'auth', heading: '404', error: 'Post not found' });
        const [tags, categories] = await Promise.all([
            Tag.find().sort({ name: 1 }).lean(),
            Category.find().sort({ name: 1 }).lean(),
        ]);
        res.render('cms/blog-view', rd(req, { item, tags, categories, title: item.title }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.getBlog = async (req, res) => {
    try {
        const item = await Blog.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateBlog = async (req, res) => {
    try {
        const data = { ...req.body };
        if (data.status === 'published' && !data.publishedAt) data.publishedAt = new Date();
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        const item = await Blog.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteBlog = async (req, res) => {
    try {
        await Blog.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Projects ─────────────────────────────────────────────────────────────────

exports.getProjectsPage = async (req, res) => {
    try {
        const [items, tags, categories] = await Promise.all([
            Project.find().sort({ order: 1, createdAt: -1 }).lean(),
            Tag.find().sort({ name: 1 }).lean(),
            Category.find().sort({ name: 1 }).lean(),
        ]);
        res.render('cms/projects', rd(req, { items, tags, categories }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createProject = async (req, res) => {
    try {
        const data = { ...req.body };
        if (!data.slug) data.slug = slugify(data.title);
        if (typeof data.techStack === 'string') {
            data.techStack = data.techStack.split(',').map(s => s.trim()).filter(Boolean);
        }
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        if (data.status === 'published' && !data.publishedAt) data.publishedAt = new Date();
        const item = await Project.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getProject = async (req, res) => {
    try {
        const item = await Project.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateProject = async (req, res) => {
    try {
        const data = { ...req.body };
        if (typeof data.techStack === 'string') {
            data.techStack = data.techStack.split(',').map(s => s.trim()).filter(Boolean);
        }
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        if (data.status === 'published' && !data.publishedAt) data.publishedAt = new Date();
        const item = await Project.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteProject = async (req, res) => {
    try {
        await Project.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Tags ─────────────────────────────────────────────────────────────────────

exports.getTagsPage = async (req, res) => {
    try {
        const LIMIT = 20;
        const page  = Math.max(1, parseInt(req.query.page) || 1);
        const skip  = (page - 1) * LIMIT;
        const [items, total] = await Promise.all([
            Tag.find().sort({ name: 1 }).skip(skip).limit(LIMIT).lean(),
            Tag.countDocuments(),
        ]);
        const totalPages = Math.max(1, Math.ceil(total / LIMIT));
        function buildPages(cur, last) {
            if (last <= 7) return Array.from({ length: last }, (_, i) => ({ num: i + 1, active: i + 1 === cur }));
            const pages = [];
            const add = (n) => pages.push(n === null ? { num: null, ellipsis: true } : { num: n, active: n === cur });
            add(1); if (cur > 3) add(null);
            for (let i = Math.max(2, cur - 1); i <= Math.min(last - 1, cur + 1); i++) add(i);
            if (cur < last - 2) add(null); add(last);
            return pages;
        }
        res.render('cms/tags', rd(req, {
            items,
            pagination: {
                page, totalPages, total,
                hasPrev: page > 1, hasNext: page < totalPages,
                prevPage: page - 1, nextPage: page + 1,
                from: total ? skip + 1 : 0, to: Math.min(skip + LIMIT, total),
                pages: buildPages(page, totalPages),
            },
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createTag = async (req, res) => {
    try {
        const item = await Tag.create(req.body);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getTag = async (req, res) => {
    try {
        const item = await Tag.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateTag = async (req, res) => {
    try {
        const item = await Tag.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteTag = async (req, res) => {
    try {
        await Tag.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Categories ───────────────────────────────────────────────────────────────

exports.getCategoriesPage = async (req, res) => {
    try {
        const LIMIT = 20;
        const page  = Math.max(1, parseInt(req.query.page) || 1);
        const skip  = (page - 1) * LIMIT;
        const [items, total] = await Promise.all([
            Category.find().sort({ name: 1 }).skip(skip).limit(LIMIT).lean(),
            Category.countDocuments(),
        ]);
        const totalPages = Math.max(1, Math.ceil(total / LIMIT));
        function buildPages(cur, last) {
            if (last <= 7) return Array.from({ length: last }, (_, i) => ({ num: i + 1, active: i + 1 === cur }));
            const pages = [];
            const add = (n) => pages.push(n === null ? { num: null, ellipsis: true } : { num: n, active: n === cur });
            add(1); if (cur > 3) add(null);
            for (let i = Math.max(2, cur - 1); i <= Math.min(last - 1, cur + 1); i++) add(i);
            if (cur < last - 2) add(null); add(last);
            return pages;
        }
        res.render('cms/categories', rd(req, {
            items,
            pagination: {
                page, totalPages, total,
                hasPrev: page > 1, hasNext: page < totalPages,
                prevPage: page - 1, nextPage: page + 1,
                from: total ? skip + 1 : 0, to: Math.min(skip + LIMIT, total),
                pages: buildPages(page, totalPages),
            },
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createCategory = async (req, res) => {
    try {
        const data = { ...req.body };
        if (!data.slug) data.slug = slugify(data.name);
        const item = await Category.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getCategory = async (req, res) => {
    try {
        const item = await Category.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateCategory = async (req, res) => {
    try {
        const item = await Category.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteCategory = async (req, res) => {
    try {
        await Category.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Subscribers ──────────────────────────────────────────────────────────────

exports.getSubscribersPage = async (req, res) => {
    try {
        const LIMIT = 20;
        const page  = Math.max(1, parseInt(req.query.page) || 1);
        const skip  = (page - 1) * LIMIT;

        const [items, total, activeCount, unsubscribedCount] = await Promise.all([
            Subscriber.find().sort({ subscribedAt: -1 }).skip(skip).limit(LIMIT).lean(),
            Subscriber.countDocuments(),
            Subscriber.countDocuments({ status: 'active' }),
            Subscriber.countDocuments({ status: 'unsubscribed' }),
        ]);

        const totalPages = Math.max(1, Math.ceil(total / LIMIT));
        function buildPages(cur, last) {
            if (last <= 7) return Array.from({ length: last }, (_, i) => ({ num: i + 1, active: i + 1 === cur }));
            const pages = [];
            const add = (n) => pages.push(n === null ? { num: null, ellipsis: true } : { num: n, active: n === cur });
            add(1); if (cur > 3) add(null);
            for (let i = Math.max(2, cur - 1); i <= Math.min(last - 1, cur + 1); i++) add(i);
            if (cur < last - 2) add(null); add(last);
            return pages;
        }

        const counts = { total, active: activeCount, unsubscribed: unsubscribedCount };
        res.render('cms/subscribers', rd(req, {
            items,
            counts,
            pagination: {
                page, totalPages, total,
                hasPrev: page > 1, hasNext: page < totalPages,
                prevPage: page - 1, nextPage: page + 1,
                from: total ? skip + 1 : 0, to: Math.min(skip + LIMIT, total),
                pages: buildPages(page, totalPages),
            },
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createSubscriber = async (req, res) => {
    try {
        const item = await Subscriber.create(req.body);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getSubscriber = async (req, res) => {
    try {
        const item = await Subscriber.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateSubscriber = async (req, res) => {
    try {
        const data = { ...req.body };
        if (data.status === 'unsubscribed' && !data.unsubscribedAt) data.unsubscribedAt = new Date();
        const item = await Subscriber.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteSubscriber = async (req, res) => {
    try {
        await Subscriber.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Newsletters ──────────────────────────────────────────────────────────────

exports.getNewslettersPage = async (req, res) => {
    try {
        const LIMIT = 12;
        const page  = Math.max(1, parseInt(req.query.page) || 1);
        const skip  = (page - 1) * LIMIT;

        const [items, total] = await Promise.all([
            Newsletter.find().sort({ createdAt: -1 }).skip(skip).limit(LIMIT).lean(),
            Newsletter.countDocuments(),
        ]);

        const totalPages = Math.max(1, Math.ceil(total / LIMIT));
        function buildPages(cur, last) {
            if (last <= 7) return Array.from({ length: last }, (_, i) => ({ num: i + 1, active: i + 1 === cur }));
            const pages = [];
            const add = (n) => pages.push(n === null ? { num: null, ellipsis: true } : { num: n, active: n === cur });
            add(1); if (cur > 3) add(null);
            for (let i = Math.max(2, cur - 1); i <= Math.min(last - 1, cur + 1); i++) add(i);
            if (cur < last - 2) add(null); add(last);
            return pages;
        }

        res.render('cms/newsletters', rd(req, {
            items,
            pagination: {
                page, totalPages, total,
                hasPrev: page > 1, hasNext: page < totalPages,
                prevPage: page - 1, nextPage: page + 1,
                from: total ? skip + 1 : 0, to: Math.min(skip + LIMIT, total),
                pages: buildPages(page, totalPages),
            },
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

// Compose page — new campaign
exports.getNewsletterNew = async (req, res) => {
    try {
        const activeCount = await Subscriber.countDocuments({ status: 'active' });
        res.render('cms/newsletter-editor', rd(req, {
            item: null,
            isNew: true,
            activeCount,
            title: 'New Campaign',
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

// Compose page — edit an existing draft (sent campaigns are locked, redirect to view)
exports.getNewsletterEdit = async (req, res) => {
    try {
        const item = await Newsletter.findById(req.params.id).lean();
        if (!item) {
            return res.status(404).render('error', { layout: 'auth', heading: 'Not found', error: 'Campaign not found.' });
        }
        if (item.status === 'sent') {
            return res.redirect(`/newsletters/${item._id}/view`);
        }
        const deliveredTo = item.deliveredTo || [];
        const activeCount = await Subscriber.countDocuments({ status: 'active', _id: { $nin: deliveredTo } });
        res.render('cms/newsletter-editor', rd(req, {
            item,
            isNew: false,
            activeCount,
            deliveredCount: deliveredTo.length,
            title: item.title,
        }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

// Read-only view page
exports.getNewsletterViewPage = async (req, res) => {
    try {
        const item = await Newsletter.findById(req.params.id).lean();
        if (!item) {
            return res.status(404).render('error', { layout: 'auth', heading: 'Not found', error: 'Campaign not found.' });
        }
        res.render('cms/newsletter-view', rd(req, { item, title: item.title }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};


exports.createNewsletter = async (req, res) => {
    try {
        const data = { ...req.body };
        // New campaigns always start as drafts; sending is explicit via /send.
        data.status = 'draft';
        delete data.sentAt;
        delete data.recipientCount;
        delete data.deliveredTo;
        const item = await Newsletter.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getNewsletter = async (req, res) => {
    try {
        const item = await Newsletter.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateNewsletter = async (req, res) => {
    try {
        const existing = await Newsletter.findById(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Not found' });

        // Content edits only — sending is handled by the dedicated /send endpoint.
        const data = { ...req.body };
        delete data.status;
        delete data.sentAt;
        delete data.recipientCount;
        delete data.deliveredTo;

        const item = await Newsletter.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteNewsletter = async (req, res) => {
    try {
        await Newsletter.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// Active subscribers for the campaign recipient picker
exports.getNewsletterRecipients = async (req, res) => {
    try {
        const subs = await Subscriber.find({ status: 'active' })
            .select('email name')
            .sort({ email: 1 })
            .lean();
        res.json(subs);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// Hidden text at the top of the email that inboxes show next to the subject.
function buildPreheader(previewText) {
    const text = (previewText || '').trim();
    if (!text) return '';
    const escaped = text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    // Invisible padding stops inboxes from filling leftover space with body text.
    const padding = '&#847;&zwnj;&nbsp;'.repeat(100);
    return `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;mso-hide:all">${escaped}${padding}</div>`;
}

// Compose the final HTML for one recipient: preview text, body and unsubscribe footer.
function buildCampaignHtml(newsletter, subscriber) {
    const content = newsletter.bodyHtml && newsletter.bodyHtml.trim()
        ? newsletter.bodyHtml
        : `<h1>${newsletter.subject || ''}</h1>`;
    const body = buildPreheader(newsletter.previewText) + content;

    const base = process.env.PORTFOLIO_URL;
    if (!base || !subscriber.unsubscribeToken) return body;

    const url = `${base.replace(/\/+$/, '')}/unsubscribe/${subscriber.unsubscribeToken}`;
    const footer = `
<hr style="margin-top:32px;border:none;border-top:1px solid #e5e5e5">
<p style="font-size:12px;color:#888;text-align:center;margin-top:16px">
  You're receiving this because you subscribed.
  <a href="${url}" style="color:#888">Unsubscribe</a>.
</p>`;
    return body + footer;
}

// Send a campaign to all active subscribers, or to a single chosen subscriber.
exports.sendNewsletter = async (req, res) => {
    try {
        const newsletter = await Newsletter.findById(req.params.id);
        if (!newsletter) return res.status(404).json({ error: 'Not found' });

        const mode = req.body.mode === 'single' ? 'single' : 'all';
        const subject = newsletter.subject;

        if (mode === 'single') {
            const subscriber = await Subscriber.findById(req.body.subscriberId);
            if (!subscriber) return res.status(404).json({ error: 'Subscriber not found' });
            if (subscriber.status !== 'active') {
                return res.status(400).json({ error: 'That subscriber is not active.' });
            }
            await sendEmail({
                to: subscriber.email,
                subject,
                html: buildCampaignHtml(newsletter, subscriber),
            });
            return res.json({ success: true, mode, sent: 1 });
        }

        // mode === 'all'
        if (newsletter.status === 'sent') {
            return res.status(400).json({ error: 'This campaign has already been sent.' });
        }

        // Skip anyone reached by an earlier, partly failed attempt.
        const subscribers = await Subscriber.find({
            status: 'active',
            _id: { $nin: newsletter.deliveredTo },
        }).sort({ _id: 1 });
        if (subscribers.length === 0) {
            return res.status(400).json({ error: 'No active subscribers to send to.' });
        }

        const messages = subscribers.map((sub) => ({
            to: sub.email,
            subject,
            html: buildCampaignHtml(newsletter, sub),
        }));

        const { sent, failed, error } = await sendBatch(messages, {
            idempotencyPrefix: `newsletter-${newsletter._id}`,
            // Save progress as we go, so an interrupted send can be resumed.
            onChunkSent: async (start, count) => {
                newsletter.deliveredTo.push(...subscribers.slice(start, start + count).map((s) => s._id));
                await newsletter.save();
            },
        });

        // Any failure keeps the campaign a draft so it can be retried.
        if (failed > 0) {
            console.warn(`Newsletter ${newsletter._id}: ${failed} failed out of ${subscribers.length}`);
            const summary = sent > 0
                ? `${sent} emails were sent, but ${failed} failed.`
                : `No emails were sent (${failed} failed).`;
            return res.status(502).json({
                error: `${summary} Reason: ${error}. The campaign is still a draft. Send it again to retry only the failed ones.`,
                sent,
                failed,
            });
        }

        newsletter.status = 'sent';
        newsletter.sentAt = new Date();
        newsletter.recipientCount = newsletter.deliveredTo.length;
        await newsletter.save();

        res.json({ success: true, mode, sent, failed });
    } catch (err) { errResponse(res, err); }
};


// ─── Work Experience ──────────────────────────────────────────────────────────

exports.getWorkExperiencePage = async (req, res) => {
    try {
        const items = await WorkExperience.find().sort({ order: 1, startDate: -1 }).lean();
        res.render('cms/work-experience', rd(req, { items }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createWorkExperience = async (req, res) => {
    try {
        const data = { ...req.body };
        if (typeof data.current === 'string') data.current = data.current === 'true';
        if (data.current) data.endDate = undefined;
        const item = await WorkExperience.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getWorkExperienceOne = async (req, res) => {
    try {
        const item = await WorkExperience.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateWorkExperience = async (req, res) => {
    try {
        const data = { ...req.body };
        if (typeof data.current === 'string') data.current = data.current === 'true';
        const item = await WorkExperience.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteWorkExperience = async (req, res) => {
    try {
        await WorkExperience.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Skills ───────────────────────────────────────────────────────────────────

exports.getSkillsPage = async (req, res) => {
    try {
        const items = await Skill.find().sort({ order: 1, name: 1 }).lean();
        res.render('cms/skills', rd(req, { items }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createSkill = async (req, res) => {
    try {
        const item = await Skill.create(req.body);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getSkill = async (req, res) => {
    try {
        const item = await Skill.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateSkill = async (req, res) => {
    try {
        const item = await Skill.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteSkill = async (req, res) => {
    try {
        await Skill.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Testimonials ─────────────────────────────────────────────────────────────

exports.getTestimonialsPage = async (req, res) => {
    try {
        const items = await Testimonial.find().sort({ order: 1, createdAt: -1 }).lean();
        res.render('cms/testimonials', rd(req, { items }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.createTestimonial = async (req, res) => {
    try {
        const data = { ...req.body };
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        const item = await Testimonial.create(data);
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.getTestimonial = async (req, res) => {
    try {
        const item = await Testimonial.findById(req.params.id).lean();
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.updateTestimonial = async (req, res) => {
    try {
        const data = { ...req.body };
        if (typeof data.featured === 'string') data.featured = data.featured === 'true';
        const item = await Testimonial.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true });
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};

exports.deleteTestimonial = async (req, res) => {
    try {
        await Testimonial.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── Site Settings ────────────────────────────────────────────────────────────

exports.getSiteSettingsPage = async (req, res) => {
    try {
        const settings = await SiteSettings.findOne().lean();
        res.render('cms/site-settings', rd(req, { settings }));
    } catch (err) {
        res.status(500).render('error', { layout: 'auth', heading: 'Error', error: err });
    }
};

exports.saveSiteSettings = async (req, res) => {
    try {
        const existing = await SiteSettings.findOne();
        let item;
        if (existing) {
            item = await SiteSettings.findByIdAndUpdate(existing._id, req.body, { returnDocument: 'after', runValidators: true });
        } else {
            item = await SiteSettings.create(req.body);
        }
        res.json({ success: true, item });
    } catch (err) { errResponse(res, err); }
};
