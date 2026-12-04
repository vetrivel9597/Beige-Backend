// require('../config/environment');
// const Cloudinary = require('cloudinary').v2;
// const { CloudinaryStorage } = require("multer-storage-cloudinary");
// const multer = require("multer");
// Cloudinary.config({
//     cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
//     api_key: process.env.CLOUDINARY_API_KEY,
//     api_secret: process.env.CLOUDINARY_API_SECRET
// });
// const CloudStorage = new CloudinaryStorage({
//     cloudinary: Cloudinary,
//     params: {
//         folder: "skincare",
//         resource_type: 'auto',
//     }
// })
// exports.uploads = multer({
//     storage: CloudStorage
// })




require("../config/environment");

const Cloudinary = require("cloudinary").v2;
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const multer = require("multer");

Cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// ======================================
// EXISTING UPLOADS
// Keep this for your existing modules
// ======================================

const CloudStorage = new CloudinaryStorage({
    cloudinary: Cloudinary,
    params: {
        folder: "skincare",
        resource_type: "auto"
    }
});

const uploads = multer({
    storage: CloudStorage
});

// ======================================
// CMS IMAGE UPLOADS
// ======================================

const CMSStorage = new CloudinaryStorage({
    cloudinary: Cloudinary,

    params: async (req, file) => {
        let folder = "skincare/cms";

        switch (file.fieldname) {
            case "desktopImage":
            case "mobileImage":
                folder = "skincare/cms/banners";
                break;

            case "coverImage":
                folder = "skincare/cms/blogs";
                break;

            case "image":
                folder = "skincare/cms/media";
                break;

            default:
                folder = "skincare/cms";
        }

        return {
            folder,
            resource_type: "image",
            allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"]
        };
    }
});

const cmsUploads = multer({
    storage: CMSStorage,
    limits: {
        fileSize: 10 * 1024 * 1024
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif"
        ];

        if (allowedTypes.includes(file.mimetype)) {
            return cb(null, true);
        }

        return cb(
            new Error("Only JPG, PNG, WEBP and GIF images are allowed")
        );
    }
});

module.exports = {
    uploads,
    cmsUploads,
    cloudinary: Cloudinary
};

