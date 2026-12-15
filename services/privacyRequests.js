const PrivacyRequest = require("../models/PrivacyRequestModel");

function getOpenDeletionRequest(userId) {
  return PrivacyRequest.findOne({ userId, type: "DELETE", status: "PENDING" })
    .select("requestId status createdAt").lean();
}

async function submitDeletionRequest(userId, requestedBy = null) {
  const open = await getOpenDeletionRequest(userId);
  if (open) return open;

  const filter = { userId, type: "DELETE", status: "PENDING" };
  const last = await PrivacyRequest.findOne({ userId, type: "DELETE", status: { $ne: "PENDING" } })
    .sort({ _id: -1 }).select("_id").lean();
  const requestId = `PR-DELETE-${userId}${last ? `-${last._id}` : ""}`;
  try {
    return await PrivacyRequest.findOneAndUpdate(
      filter, { $setOnInsert: { requestedBy, requestId } },
      { new: true, upsert: true }
    ).select("requestId status createdAt").lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await getOpenDeletionRequest(userId);
    if (existing) return existing;
    throw error;
  }
}

module.exports = { getOpenDeletionRequest, submitDeletionRequest };
