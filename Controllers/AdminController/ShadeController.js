const mongoose = require("mongoose");
const multer = require("multer");
const Shade = require("../../models/Shade");
const cloudinary = require("../../config/cloudinary");
const { families } = require("../../services/lookRecipeOptions");
const { legacyShade, publicShade, beautyShadeVariants } = require("../../services/shadeLibrary");
const { inspectSwatch } = require("../../utils/swatchPhoto");
const { isLabConsistent } = require("../../utils/shadeColor");

const isId = mongoose.isObjectIdOrHexString;
const errorWithStatus = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => errorWithStatus(404, "Shade not found.");
const changed = () => errorWithStatus(409, "This shade changed. Reload the library and try again.");

function handleError(error, res, next) {
  if (error.code === 11000) {
    if (error.keyPattern?.code) return next(errorWithStatus(409, "That shade code is already in use."));
    if (error.keyPattern?.variantIds) return next(errorWithStatus(409, "A selected variant is already linked to another shade."));
    return next(changed());
  }
  if (error.name === "VersionError" || error.name === "DocumentNotFoundError") return next(changed());
  if (error instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({ status: false, message: Object.values(error.errors).map(({ message }) => message).join(" ") });
  }
  return next(error);
}

const upload = multer({
  storage: multer.memoryStorage(),
  // Photo submissions contain both the image and the JSON `shade` field.
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2, fieldSize: 64 * 1024 },
}).single("swatch");

exports.upload = (req, res, next) => upload(req, res, (error) => {
  if (error) return next(errorWithStatus(400, "Upload one JPG, PNG or WebP swatch image up to 5 MB."));
  return next();
});

async function readPhoto(file) {
  if (!file) throw errorWithStatus(400, "Choose a swatch photo.");
  try {
    return await inspectSwatch(file.buffer);
  } catch {
    throw errorWithStatus(400, "Use a readable JPG, PNG or WebP with a visible swatch in the centre.");
  }
}

exports.measure = async (req, res, next) => {
  try {
    const { hex, lab } = await readPhoto(req.file);
    res.json({ status: true, hex, lab });
  } catch (error) {
    next(error);
  }
};

// Always hand publicShade a real array, so a missing variantIds can never crash it.
function adminShade(shade, variantIds) {
  const ids = Array.isArray(variantIds) ? variantIds : Array.from(shade.variantIds || []);
  return { ...publicShade(shade, ids), swatchPublicId: shade.swatchPublicId || "", version: shade.__v ?? null };
}

// Treat a missing list as empty (an empty id list must not mean "all variants").
const variantsFor = async (ids) => (ids && ids.length ? (await beautyShadeVariants(ids)) || [] : []);

exports.list = async (req, res, next) => {
  try {
    const [variantsRaw, recordsRaw] = await Promise.all([beautyShadeVariants(), Shade.find().lean()]);

    const variants = Array.isArray(variantsRaw) ? variantsRaw : [];
    const records = (Array.isArray(recordsRaw) ? recordsRaw : []).map((shade) => ({
      ...shade,
      variantIds: Array.isArray(shade.variantIds) ? shade.variantIds : [],
    }));

    const ids = new Set(variants.map(({ _id }) => String(_id)));
    const covered = new Set(records.flatMap(({ _id, variantIds }) => [String(_id), ...variantIds.map(String)]));

    let shades = records
      .filter(({ deleted }) => !deleted)
      .map((shade) => adminShade(shade, shade.variantIds.filter((id) => ids.has(String(id)))));

    for (const variant of variants) {
      if (variant.shadeProfile && !covered.has(String(variant._id))) {
        // Legacy shade: it is linked to its own variant.
        shades.push(adminShade(legacyShade(variant), [variant._id]));
      }
    }

    const q = String(req.query.q || "").trim().toLowerCase();
    if (q) {
      shades = shades.filter(({ name, code, colorFamily, hex }) =>
        [name, code, colorFamily, hex].some((value) => String(value || "").toLowerCase().includes(q)));
    }
    for (const key of ["undertone", "finish", "colorFamily"]) {
      if (req.query[key]) shades = shades.filter((shade) => shade[key] === String(req.query[key]).toLowerCase());
    }
    if (req.query.depth !== undefined) {
      const depth = Number(req.query.depth);
      if (!Number.isInteger(depth) || depth < 1 || depth > 10) throw errorWithStatus(400, "Depth filter must be from 1 to 10.");
      shades = shades.filter((shade) => shade.depth === depth);
    }

    shades.sort((left, right) =>
      (left.depth ?? 11) - (right.depth ?? 11) || String(left.name || "").localeCompare(String(right.name || "")));

    const total = shades.length;
    let pagination;
    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Number(req.query.page || 1);
      const limit = Number(req.query.limit || 24);
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw errorWithStatus(400, "Use a valid page and a limit from 1 to 100.");
      }
      shades = shades.slice((page - 1) * limit, page * limit);
      pagination = { page, limit, total, pages: Math.ceil(total / limit) };
    }

    res.json({
      status: true,
      shades,
      ...(pagination && { pagination }),
      families: families || [],
      variants: variants.map(({ _id, variantName, sku, productId }) => ({ _id, variantName, sku, productId })),
    });
  } catch (error) {
    next(error);
  }
};

async function findShade(id) {
  if (!isId(id)) throw errorWithStatus(400, "Invalid shade ID.");
  const record = await Shade.findById(id);
  if (record?.deleted) throw notFound();
  if (record) return { record };
  const [variant] = (await beautyShadeVariants([id])) || [];
  if (!variant?.shadeProfile) throw notFound();
  return { legacy: legacyShade(variant) };
}

exports.get = async (req, res, next) => {
  try {
    const { record, legacy } = await findShade(req.params.id);
    const shade = record || legacy;
    const variants = await variantsFor(shade.variantIds);
    res.json({ status: true, shade: adminShade(shade, variants.map(({ _id }) => _id)) });
  } catch (error) {
    next(error);
  }
};

const numeric = (value) => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return Number(value);
  return NaN;
};

function getPayload(req) {
  let data = req.body;
  if (req.is("multipart/form-data")) {
    try {
      data = JSON.parse(req.body.shade);
    } catch {
      throw errorWithStatus(400, "Invalid shade details.");
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw errorWithStatus(400, "Invalid shade details.");
  const { name, code, hex, lab, undertone, depth, finish, swatchUrl, colorFamily = "", variantIds = [], version } = data;
  if (![name, code, hex, undertone, finish, colorFamily].every((value) => typeof value === "string") ||
      (swatchUrl !== undefined && typeof swatchUrl !== "string")) {
    throw errorWithStatus(400, "Enter valid shade details.");
  }
  const channels = { l: numeric(lab?.l), a: numeric(lab?.a), b: numeric(lab?.b) };
  if (!Object.values(channels).every(Number.isFinite) || channels.l < 0 || channels.l > 100) {
    throw errorWithStatus(400, "Enter all three LAB values. L must be between 0 and 100.");
  }
  if (!Number.isInteger(numeric(depth)) || numeric(depth) < 1 || numeric(depth) > 10) {
    throw errorWithStatus(400, "Select a Monk depth from 1 to 10.");
  }
  if (!Array.isArray(variantIds) || !variantIds.every((id) => typeof id === "string" && isId(id))) {
    throw errorWithStatus(400, "Select valid beauty shade variants.");
  }
  return {
    payload: { name, code, hex: hex.trim(), lab: channels, undertone, depth: numeric(depth), finish,
      swatchUrl, colorFamily, variantIds: [...new Set(variantIds.map((id) => id.toLowerCase()))] },
    version,
  };
}

async function validateLinks(ids, shadeId) {
  if (!ids.length) return;
  const variants = (await beautyShadeVariants(ids)) || [];
  if (variants.length !== ids.length) throw errorWithStatus(400, "Select SHADE variants belonging to beauty products.");
  const legacyIds = variants.filter(({ _id, shadeProfile }) => shadeProfile && String(_id) !== String(shadeId))
    .map(({ _id }) => _id);
  const superseded = await Shade.countDocuments({ _id: { $in: legacyIds } });
  if (superseded !== legacyIds.length) throw errorWithStatus(409, "A variant already has a legacy shade. Edit or delete that shade first.");
}

// Best effort: Cloudinary throws synchronously when it is not configured, and the shade change is already saved.
async function discardPhoto(publicId) {
  try { await cloudinary.uploader.destroy(publicId); }
  catch (error) { console.error("Unable to remove a shade photo:", error.message); }
}

async function storePhoto(image) {
  try {
    return await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream({ folder: "products/shades", resource_type: "image" },
        (error, result) => error ? reject(error) : resolve(result)).end(image);
    });
  } catch {
    throw errorWithStatus(502, "Swatch upload failed. Try again.");
  }
}

async function save(req, res, next) {
  let asset;
  try {
    const { payload, version } = getPayload(req);
    const { record, legacy } = req.params.id ? await findShade(req.params.id) : {};
    if (version !== undefined && version !== (record?.__v ?? null)) throw changed();
    const previousColour = record || legacy;
    const unchangedColour = previousColour && previousColour.hex === payload.hex.toUpperCase() &&
      ["l", "a", "b"].every((channel) => Number(previousColour.lab?.[channel]) === payload.lab[channel]);
    // Preserve legacy records when editing their metadata. Any actual colour edit,
    // and every new shade, must keep the displayed HEX and matching LAB in sync.
    if (!unchangedColour && !isLabConsistent(payload.hex, payload.lab)) {
      throw errorWithStatus(400, "HEX and LAB describe different colours. Recalculate one from the other before saving.");
    }
    await Shade.init();
    const shade = record || new Shade(legacy ? { _id: legacy._id, legacy: true } : {});
    await validateLinks(payload.variantIds, shade._id);
    const oldPublicId = shade.swatchPublicId;
    const oldSwatchUrl = shade.swatchUrl;
    shade.set(payload);
    if (req.file) {
      await shade.validate(Object.keys(payload).filter((key) => key !== "swatchUrl"));
      const { image } = await readPhoto(req.file);
      asset = await storePhoto(image);
      shade.swatchUrl = asset.secure_url;
      shade.swatchPublicId = asset.public_id || "";
    } else if (payload.swatchUrl !== oldSwatchUrl) {
      // A manually supplied URL replaces a previously uploaded Cloudinary asset.
      shade.swatchPublicId = "";
    }
    await shade.save();
    if (oldPublicId && oldPublicId !== shade.swatchPublicId) {
      await discardPhoto(oldPublicId);
    }
    const saved = adminShade(shade);
    return res.status(req.params.id ? 200 : 201).json({ status: true, shade: saved, shadeProfile: saved });
  } catch (error) {
    // A network failure may have occurred after MongoDB accepted the write.
    if (asset && (error.status || error.code === 11000 || error instanceof mongoose.Error.ValidationError ||
        ["VersionError", "DocumentNotFoundError"].includes(error.name))) {
      await discardPhoto(asset.public_id);
    }
    return handleError(error, res, next);
  }
}

exports.create = save;
exports.update = save;

exports.remove = async (req, res, next) => {
  try {
    const { record, legacy } = await findShade(req.params.id);
    if (req.body?.version !== undefined && req.body.version !== (record?.__v ?? null)) throw changed();
    const linkedIds = (record || legacy).variantIds || [];
    if (linkedIds.length) {
      const linked = (await beautyShadeVariants(linkedIds)) || [];
      if (linked.length) throw errorWithStatus(409, "Unlink this shade from its active beauty variants before deleting it.");
    }
    const publicId = record?.swatchPublicId;
    if (legacy) {
      await new Shade({ _id: legacy._id, legacy: true, deleted: true }).save({ validateBeforeSave: false });
    } else {
      const filter = { _id: record._id, __v: record.__v };
      const result = record.legacy
        ? await Shade.updateOne(filter, {
          $set: { deleted: true, variantIds: [] },
          $unset: { name: 1, code: 1, hex: 1, lab: 1, undertone: 1, depth: 1, finish: 1, colorFamily: 1, swatchUrl: 1, swatchPublicId: 1 },
          $inc: { __v: 1 },
        })
        : await Shade.deleteOne(filter);
      if (!(result.modifiedCount || result.deletedCount)) throw changed();
    }
    if (publicId) await discardPhoto(publicId);
    return res.json({ status: true });
  } catch (error) {
    return handleError(error, res, next);
  }
};
