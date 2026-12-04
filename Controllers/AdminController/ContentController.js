const mongoose = require("mongoose");

const LandingPageModel = require("../../models/LandingPage");
const BannerModel = require("../../models/Banner");
const BlogModel = require("../../models/Blog");
const StaticPageModel = require("../../models/StaticPage");
const MediaModel = require("../../models/Media");

const getAdminId = (req) =>
    req.admin?._id || req.user?._id || null;

const makeSlug = (value = "") =>
    String(value)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

const escapeRegex = (value = "") =>
    String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getPagination = (req) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(
        Math.max(Number(req.query.limit) || 10, 1),
        100
    );

    return {
        page,
        limit,
        skip: (page - 1) * limit
    };
};

/* =====================================================
   1. LANDING PAGE BUILDER
===================================================== */

// GET LANDING PAGE

exports.getLandingPage = async (req, res) => {
    try {
        let landingPage = await LandingPageModel.findOne({
            pageKey: "HOME"
        }).lean();

        if (!landingPage) {
            landingPage = await LandingPageModel.create({
                pageKey: "HOME",
                sections: [
                    {
                        sectionKey: "HERO_BANNER",
                        title: "Hero Banner",
                        displayOrder: 1
                    },
                    {
                        sectionKey: "COLLECTIONS",
                        title: "Collections",
                        displayOrder: 2
                    },
                    {
                        sectionKey: "SKINAI_PROMO",
                        title: "SkinAI Promo",
                        displayOrder: 3
                    },
                    {
                        sectionKey: "LOOKAI_PROMO",
                        title: "LookAI Promo",
                        displayOrder: 4
                    },
                    {
                        sectionKey: "BESTSELLERS",
                        title: "Bestsellers",
                        displayOrder: 5
                    },
                    {
                        sectionKey: "TESTIMONIALS",
                        title: "Testimonials",
                        displayOrder: 6
                    },
                    {
                        sectionKey: "BLOG",
                        title: "Blog",
                        displayOrder: 7
                    }
                ]
            });

            landingPage = landingPage.toObject();
        }

        return res.status(200).json({
            status: true,
            message: "Landing page fetched successfully",
            data: landingPage
        });

    } catch (error) {
        console.error("Get Landing Page Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch landing page",
            error: error.message
        });
    }
};


// UPDATE LANDING PAGE

exports.updateLandingPage = async (req, res) => {
    try {
        const { sections } = req.body;

        if (!Array.isArray(sections)) {
            return res.status(400).json({
                status: false,
                message: "Sections must be an array"
            });
        }

        const formattedSections = sections.map((section, index) => ({
            sectionKey: section.sectionKey,
            title: section.title || "",
            subtitle: section.subtitle || "",
            description: section.description || "",
            image: section.image || "",
            mobileImage: section.mobileImage || "",
            link: section.link || "",
            buttonText: section.buttonText || "",
            enabled: section.enabled !== false,
            displayOrder: Number(section.displayOrder) || index + 1,
            settings: section.settings || {}
        }));

        if (formattedSections.some((section) => !section.sectionKey)) {
            return res.status(400).json({
                status: false,
                message: "Every section must have a sectionKey"
            });
        }

        const landingPage = await LandingPageModel.findOneAndUpdate(
            { pageKey: "HOME" },
            {
                $set: {
                    sections: formattedSections,
                    updatedBy: getAdminId(req)
                }
            },
            {
                new: true,
                upsert: true,
                runValidators: true
            }
        );

        return res.status(200).json({
            status: true,
            message: "Landing page updated successfully",
            data: landingPage
        });

    } catch (error) {
        console.error("Update Landing Page Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to update landing page",
            error: error.message
        });
    }
};


/* =====================================================
   2. BANNER MANAGEMENT
===================================================== */

// GET ALL BANNERS

exports.getBanners = async (req, res) => {
    try {
        const { page, limit, skip } = getPagination(req);
        const { search = "", status = "" } = req.query;

        const filter = {};

        if (search.trim()) {
            const regex = new RegExp(escapeRegex(search.trim()), "i");

            filter.$or = [
                { title: regex },
                { link: regex }
            ];
        }

        if (["ACTIVE", "INACTIVE"].includes(status)) {
            filter.status = status;
        }

        const [banners, total] = await Promise.all([
            BannerModel.find(filter)
                .sort({ displayOrder: 1, createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),

            BannerModel.countDocuments(filter)
        ]);

        return res.status(200).json({
            status: true,
            message: "Banners fetched successfully",
            data: banners,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });

    } catch (error) {
        console.error("Get Banners Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch banners",
            error: error.message
        });
    }
};


// CREATE BANNER

exports.createBanner = async (req, res) => {
    try {
        const {
            title,
            desktopImage,
            mobileImage,
            link,
            startDate,
            endDate,
            displayOrder,
            status
        } = req.body;

        const desktopFile = req.files?.desktopImage?.[0] || req.file;
        const mobileFile = req.files?.mobileImage?.[0];

        const desktopUrl =
            desktopFile?.path ||
            desktopFile?.secure_url ||
            desktopImage;

        const mobileUrl =
            mobileFile?.path ||
            mobileFile?.secure_url ||
            mobileImage ||
            "";

        if (!title?.trim() || !desktopUrl) {
            return res.status(400).json({
                status: false,
                message: "Banner title and desktop image are required"
            });
        }

        const bannerStatus = status || "ACTIVE";

        if (!["ACTIVE", "INACTIVE"].includes(bannerStatus)) {
            return res.status(400).json({
                status: false,
                message: "Invalid banner status"
            });
        }

        if (
            startDate &&
            endDate &&
            new Date(endDate) < new Date(startDate)
        ) {
            return res.status(400).json({
                status: false,
                message: "End date cannot be before start date"
            });
        }

        const banner = await BannerModel.create({
            title: title.trim(),
            desktopImage: desktopUrl,
            mobileImage: mobileUrl,
            link: link || "",
            startDate: startDate || null,
            endDate: endDate || null,
            displayOrder: Number(displayOrder) || 0,
            status: bannerStatus,
            createdBy: getAdminId(req)
        });

        return res.status(201).json({
            status: true,
            message: "Banner created successfully",
            data: banner
        });

    } catch (error) {
        console.error("Create Banner Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to create banner",
            error: error.message
        });
    }
};


// UPDATE BANNER

exports.updateBanner = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid banner ID"
            });
        }

        const banner = await BannerModel.findById(id);

        if (!banner) {
            return res.status(404).json({
                status: false,
                message: "Banner not found"
            });
        }

        const allowedFields = [
            "title",
            "link",
            "startDate",
            "endDate",
            "displayOrder",
            "status"
        ];

        allowedFields.forEach((field) => {
            if (req.body[field] !== undefined) {
                banner[field] = req.body[field];
            }
        });

        const desktopFile = req.files?.desktopImage?.[0] || req.file;
        const mobileFile = req.files?.mobileImage?.[0];

        if (desktopFile) {
            banner.desktopImage =
                desktopFile.path ||
                desktopFile.secure_url ||
                banner.desktopImage;
        } else if (req.body.desktopImage !== undefined) {
            banner.desktopImage = req.body.desktopImage;
        }

        if (mobileFile) {
            banner.mobileImage =
                mobileFile.path ||
                mobileFile.secure_url;
        } else if (req.body.mobileImage !== undefined) {
            banner.mobileImage = req.body.mobileImage;
        }

        if (
            banner.startDate &&
            banner.endDate &&
            new Date(banner.endDate) < new Date(banner.startDate)
        ) {
            return res.status(400).json({
                status: false,
                message: "End date cannot be before start date"
            });
        }

        await banner.save();

        return res.status(200).json({
            status: true,
            message: "Banner updated successfully",
            data: banner
        });

    } catch (error) {
        console.error("Update Banner Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to update banner",
            error: error.message
        });
    }
};


// DELETE BANNER

exports.deleteBanner = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid banner ID"
            });
        }

        const banner = await BannerModel.findByIdAndDelete(id);

        if (!banner) {
            return res.status(404).json({
                status: false,
                message: "Banner not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Banner deleted successfully"
        });

    } catch (error) {
        console.error("Delete Banner Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to delete banner",
            error: error.message
        });
    }
};


/* =====================================================
   3. BLOG MANAGEMENT
===================================================== */

// GET ALL BLOGS

exports.getBlogs = async (req, res) => {
    try {
        const { page, limit, skip } = getPagination(req);
        const { search = "", status = "" } = req.query;

        const filter = {};

        if (search.trim()) {
            const regex = new RegExp(escapeRegex(search.trim()), "i");

            filter.$or = [
                { title: regex },
                { slug: regex },
                { author: regex },
                { tags: regex }
            ];
        }

        if (["DRAFT", "PUBLISHED", "SCHEDULED"].includes(status)) {
            filter.status = status;
        }

        const [blogs, total] = await Promise.all([
            BlogModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),

            BlogModel.countDocuments(filter)
        ]);

        return res.status(200).json({
            status: true,
            message: "Blogs fetched successfully",
            data: blogs,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });

    } catch (error) {
        console.error("Get Blogs Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch blogs",
            error: error.message
        });
    }
};


// GET SINGLE BLOG

exports.getSingleBlog = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid blog ID"
            });
        }

        const blog = await BlogModel.findById(id).lean();

        if (!blog) {
            return res.status(404).json({
                status: false,
                message: "Blog not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Blog fetched successfully",
            data: blog
        });

    } catch (error) {
        console.error("Get Single Blog Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch blog",
            error: error.message
        });
    }
};


// CREATE BLOG

exports.createBlog = async (req, res) => {
    try {
        const {
            title,
            slug,
            excerpt,
            content,
            tags,
            author,
            seoTitle,
            seoDescription,
            seoKeywords,
            status,
            publishAt
        } = req.body;

        if (!title?.trim() || !content?.trim()) {
            return res.status(400).json({
                status: false,
                message: "Blog title and content are required"
            });
        }

        const blogStatus = status || "DRAFT";

        if (!["DRAFT", "PUBLISHED", "SCHEDULED"].includes(blogStatus)) {
            return res.status(400).json({
                status: false,
                message: "Invalid blog status"
            });
        }

        const blogSlug = makeSlug(slug || title);

        if (!blogSlug) {
            return res.status(400).json({
                status: false,
                message: "Valid blog slug is required"
            });
        }

        const existingBlog = await BlogModel.findOne({
            slug: blogSlug
        });

        if (existingBlog) {
            return res.status(409).json({
                status: false,
                message: "Blog slug already exists"
            });
        }

        const coverImage =
            req.file?.path ||
            req.file?.secure_url ||
            req.body.coverImage ||
            "";

        const parsedPublishAt = publishAt ? new Date(publishAt) : null;

        if (
            blogStatus === "SCHEDULED" &&
            (!parsedPublishAt || Number.isNaN(parsedPublishAt.getTime()))
        ) {
            return res.status(400).json({
                status: false,
                message: "Valid publish date is required for scheduled blog"
            });
        }

        const blog = await BlogModel.create({
            title: title.trim(),
            slug: blogSlug,
            excerpt: excerpt || "",
            coverImage,
            content,
            tags: Array.isArray(tags)
                ? tags
                : String(tags || "").split(",").map((tag) => tag.trim()).filter(Boolean),
            author: author || "",
            seoTitle: seoTitle || "",
            seoDescription: seoDescription || "",
            seoKeywords: Array.isArray(seoKeywords)
                ? seoKeywords
                : String(seoKeywords || "").split(",").map((item) => item.trim()).filter(Boolean),
            status: blogStatus,
            publishAt: blogStatus === "SCHEDULED" ? parsedPublishAt : null,
            publishedAt: blogStatus === "PUBLISHED" ? new Date() : null,
            createdBy: getAdminId(req)
        });

        return res.status(201).json({
            status: true,
            message: "Blog created successfully",
            data: blog
        });

    } catch (error) {
        console.error("Create Blog Error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                status: false,
                message: "Blog slug already exists"
            });
        }

        return res.status(500).json({
            status: false,
            message: "Unable to create blog",
            error: error.message
        });
    }
};


// UPDATE BLOG

exports.updateBlog = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid blog ID"
            });
        }

        const blog = await BlogModel.findById(id);

        if (!blog) {
            return res.status(404).json({
                status: false,
                message: "Blog not found"
            });
        }

        const fields = [
            "title",
            "excerpt",
            "content",
            "author",
            "seoTitle",
            "seoDescription",
            "status"
        ];

        fields.forEach((field) => {
            if (req.body[field] !== undefined) {
                blog[field] = req.body[field];
            }
        });

        if (req.body.slug !== undefined || req.body.title !== undefined) {
            blog.slug = makeSlug(req.body.slug || req.body.title || blog.title);
        }

        if (req.body.tags !== undefined) {
            blog.tags = Array.isArray(req.body.tags)
                ? req.body.tags
                : String(req.body.tags).split(",").map((tag) => tag.trim()).filter(Boolean);
        }

        if (req.body.seoKeywords !== undefined) {
            blog.seoKeywords = Array.isArray(req.body.seoKeywords)
                ? req.body.seoKeywords
                : String(req.body.seoKeywords).split(",").map((item) => item.trim()).filter(Boolean);
        }

        if (req.body.publishAt !== undefined) {
            blog.publishAt = req.body.publishAt || null;
        }

        if (req.file) {
            blog.coverImage =
                req.file.path ||
                req.file.secure_url ||
                blog.coverImage;
        } else if (req.body.coverImage !== undefined) {
            blog.coverImage = req.body.coverImage;
        }

        if (!["DRAFT", "PUBLISHED", "SCHEDULED"].includes(blog.status)) {
            return res.status(400).json({
                status: false,
                message: "Invalid blog status"
            });
        }

        if (blog.status === "SCHEDULED") {
            const date = blog.publishAt ? new Date(blog.publishAt) : null;

            if (!date || Number.isNaN(date.getTime())) {
                return res.status(400).json({
                    status: false,
                    message: "Valid publish date is required"
                });
            }
        }

        if (blog.status === "PUBLISHED" && !blog.publishedAt) {
            blog.publishedAt = new Date();
        }

        if (blog.status !== "PUBLISHED") {
            blog.publishedAt = null;
        }

        await blog.save();

        return res.status(200).json({
            status: true,
            message: "Blog updated successfully",
            data: blog
        });

    } catch (error) {
        console.error("Update Blog Error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                status: false,
                message: "Blog slug already exists"
            });
        }

        return res.status(500).json({
            status: false,
            message: "Unable to update blog",
            error: error.message
        });
    }
};


// DELETE BLOG

exports.deleteBlog = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid blog ID"
            });
        }

        const blog = await BlogModel.findByIdAndDelete(id);

        if (!blog) {
            return res.status(404).json({
                status: false,
                message: "Blog not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Blog deleted successfully"
        });

    } catch (error) {
        console.error("Delete Blog Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to delete blog",
            error: error.message
        });
    }
};



/* =====================================================
   4. STATIC PAGE MANAGEMENT
===================================================== */

// GET ALL STATIC PAGES

exports.getStaticPages = async (req, res) => {
    try {
        const { page, limit, skip } = getPagination(req);
        const { search = "", status = "" } = req.query;

        const filter = {};

        if (search.trim()) {
            const regex = new RegExp(escapeRegex(search.trim()), "i");

            filter.$or = [
                { title: regex },
                { slug: regex }
            ];
        }

        if (["DRAFT", "PUBLISHED"].includes(status)) {
            filter.status = status;
        }

        const [pages, total] = await Promise.all([
            StaticPageModel.find(filter)
                .sort({ title: 1 })
                .skip(skip)
                .limit(limit)
                .lean(),

            StaticPageModel.countDocuments(filter)
        ]);

        return res.status(200).json({
            status: true,
            message: "Static pages fetched successfully",
            data: pages,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });

    } catch (error) {
        console.error("Get Static Pages Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch static pages",
            error: error.message
        });
    }
};


// GET SINGLE STATIC PAGE

exports.getSingleStaticPage = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid page ID"
            });
        }

        const page = await StaticPageModel.findById(id).lean();

        if (!page) {
            return res.status(404).json({
                status: false,
                message: "Static page not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Static page fetched successfully",
            data: page
        });

    } catch (error) {
        console.error("Get Single Static Page Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch static page",
            error: error.message
        });
    }
};


// CREATE STATIC PAGE

exports.createStaticPage = async (req, res) => {
    try {
        const {
            title,
            slug,
            pageType,
            content,
            seoTitle,
            seoDescription,
            status
        } = req.body;

        if (!title?.trim() || !content?.trim()) {
            return res.status(400).json({
                status: false,
                message: "Page title and content are required"
            });
        }

        const pageStatus = status || "DRAFT";

        if (!["DRAFT", "PUBLISHED"].includes(pageStatus)) {
            return res.status(400).json({
                status: false,
                message: "Invalid page status"
            });
        }

        const pageSlug = makeSlug(slug || title);

        const existingPage = await StaticPageModel.findOne({
            slug: pageSlug
        });

        if (existingPage) {
            return res.status(409).json({
                status: false,
                message: "Page slug already exists"
            });
        }

        const page = await StaticPageModel.create({
            title: title.trim(),
            slug: pageSlug,
            pageType: pageType || "",
            content,
            seoTitle: seoTitle || "",
            seoDescription: seoDescription || "",
            status: pageStatus,
            publishedAt: pageStatus === "PUBLISHED" ? new Date() : null,
            createdBy: getAdminId(req)
        });

        return res.status(201).json({
            status: true,
            message: "Static page created successfully",
            data: page
        });

    } catch (error) {
        console.error("Create Static Page Error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                status: false,
                message: "Page slug already exists"
            });
        }

        return res.status(500).json({
            status: false,
            message: "Unable to create static page",
            error: error.message
        });
    }
};


// UPDATE STATIC PAGE

exports.updateStaticPage = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid page ID"
            });
        }

        const page = await StaticPageModel.findById(id);

        if (!page) {
            return res.status(404).json({
                status: false,
                message: "Static page not found"
            });
        }

        const fields = [
            "title",
            "pageType",
            "content",
            "seoTitle",
            "seoDescription",
            "status"
        ];

        fields.forEach((field) => {
            if (req.body[field] !== undefined) {
                page[field] = req.body[field];
            }
        });

        if (req.body.slug !== undefined || req.body.title !== undefined) {
            page.slug = makeSlug(req.body.slug || req.body.title || page.title);
        }

        if (!["DRAFT", "PUBLISHED"].includes(page.status)) {
            return res.status(400).json({
                status: false,
                message: "Invalid page status"
            });
        }

        page.publishedAt =
            page.status === "PUBLISHED"
                ? (page.publishedAt || new Date())
                : null;

        await page.save();

        return res.status(200).json({
            status: true,
            message: "Static page updated successfully",
            data: page
        });

    } catch (error) {
        console.error("Update Static Page Error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                status: false,
                message: "Page slug already exists"
            });
        }

        return res.status(500).json({
            status: false,
            message: "Unable to update static page",
            error: error.message
        });
    }
};


// DELETE STATIC PAGE

exports.deleteStaticPage = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid page ID"
            });
        }

        const page = await StaticPageModel.findByIdAndDelete(id);

        if (!page) {
            return res.status(404).json({
                status: false,
                message: "Static page not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Static page deleted successfully"
        });

    } catch (error) {
        console.error("Delete Static Page Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to delete static page",
            error: error.message
        });
    }
};


/* =====================================================
   5. MEDIA LIBRARY
===================================================== */

// GET ALL MEDIA

exports.getMedia = async (req, res) => {
    try {
        const { page, limit, skip } = getPagination(req);
        const { search = "", folder = "" } = req.query;

        const filter = {};

        if (search.trim()) {
            const regex = new RegExp(escapeRegex(search.trim()), "i");

            filter.$or = [
                { fileName: regex },
                { altText: regex },
                { folder: regex }
            ];
        }

        if (folder.trim()) {
            filter.folder = folder.trim();
        }

        const [media, total] = await Promise.all([
            MediaModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),

            MediaModel.countDocuments(filter)
        ]);

        return res.status(200).json({
            status: true,
            message: "Media fetched successfully",
            data: media,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });

    } catch (error) {
        console.error("Get Media Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to fetch media",
            error: error.message
        });
    }
};


// UPLOAD MEDIA

exports.uploadMedia = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                status: false,
                message: "Please select a media file"
            });
        }

        const imageUrl =
            req.file.path ||
            req.file.secure_url ||
            req.file.url;

        if (!imageUrl) {
            return res.status(400).json({
                status: false,
                message: "Unable to get uploaded file URL"
            });
        }

        const media = await MediaModel.create({
            fileName: req.file.originalname || req.file.filename || "uploaded-file",
            url: imageUrl,
            publicId: req.file.filename || req.file.public_id || "",
            mimeType: req.file.mimetype || "",
            size: req.file.size || 0,
            altText: req.body.altText || "",
            folder: req.body.folder || "cms",
            uploadedBy: getAdminId(req)
        });

        return res.status(201).json({
            status: true,
            message: "Media uploaded successfully",
            data: media
        });

    } catch (error) {
        console.error("Upload Media Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to upload media",
            error: error.message
        });
    }
};


// DELETE MEDIA

exports.deleteMedia = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                status: false,
                message: "Invalid media ID"
            });
        }

        const media = await MediaModel.findByIdAndDelete(id);

        if (!media) {
            return res.status(404).json({
                status: false,
                message: "Media not found"
            });
        }

        return res.status(200).json({
            status: true,
            message: "Media deleted successfully"
        });

    } catch (error) {
        console.error("Delete Media Error:", error);

        return res.status(500).json({
            status: false,
            message: "Unable to delete media",
            error: error.message
        });
    }
};