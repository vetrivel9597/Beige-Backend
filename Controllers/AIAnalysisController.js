const { isValidObjectId } = require('mongoose');
const AIAnalysis = require('../models/AIAnalysis');

async function list(req, res, next) {
  try {
    const analyses = await AIAnalysis.find({ userId: res.locals.user_id })
      .select('mode analysis makeup recommendedProducts createdAt feedback.assessment feedback.submittedAt feedback.part feedback.comment')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.json({ status: true, analyses });
  } catch (error) { return next(error); }
}

async function removeAll(req, res, next) {
  try {
    const result = await AIAnalysis.deleteMany({ userId: res.locals.user_id });
    return res.json({ status: true, deletedCount: result.deletedCount });
  } catch (error) { return next(error); }
}

async function submitFeedback(req, res, next) {
  try {
    const { id } = req.params;
    const { assessment, part = "", comment = "" } = req.body?.data || req.body || {};
    if (!isValidObjectId(id) || !['ACCURATE', 'INACCURATE', 'SAFETY_CONCERN'].includes(assessment) ||
        !['', 'SKIN_TYPE', 'CONCERN', 'SHADE', 'PRODUCT'].includes(part) ||
        typeof comment !== 'string' || comment.length > 500) {
      return res.status(400).json({ status: false, message: 'Choose a feedback option.' });
    }
    const feedback = { assessment, part, comment: comment.trim(), submittedAt: new Date() };
    const result = await AIAnalysis.updateOne({ _id: id, userId: res.locals.user_id }, { $set: { feedback } });
    if (!result.matchedCount) return res.status(404).json({ status: false, message: 'Saved assessment not found.' });
    return res.json({ status: true, feedback });
  } catch (error) { return next(error); }
}

module.exports = { list, removeAll, submitFeedback };
