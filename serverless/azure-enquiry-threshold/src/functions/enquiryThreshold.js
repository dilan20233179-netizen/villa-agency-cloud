// Azure Function (HTTP trigger): KandyHomes enquiry-threshold notifier
// Called by the Viewing & Enquiry Service when a property gets more than 10 enquiries.
// Writes a JSON notification record into Azure Blob Storage (object storage).
const { app } = require('@azure/functions');
const { BlobServiceClient } = require('@azure/storage-blob');

const CONTAINER = process.env.NOTIFY_CONTAINER || 'notifications';

app.http('enquiryThreshold', {
  methods: ['POST'],
  authLevel: 'function',            // caller must send the function key (x-functions-key)
  handler: async (request, context) => {
    let body;
    try { body = await request.json(); } catch { return { status: 400, jsonBody: { error: 'Invalid JSON' } }; }
    const { property_id, agent_id, timestamp, total_enquiries } = body || {};
    if (!property_id || !total_enquiries) {
      return { status: 400, jsonBody: { error: 'property_id and total_enquiries are required' } };
    }
    const record = {
      property_id,
      agent_id: agent_id ?? null,
      timestamp: timestamp || new Date().toISOString(),
      total_enquiries,
      message: `Property ${property_id} has received ${total_enquiries} enquiries. Assigned agent ${agent_id ?? 'unassigned'} should follow up.`,
    };
    const blobName = `property-${property_id}/${record.timestamp.replace(/[:.]/g, '-')}.json`;
    const service = BlobServiceClient.fromConnectionString(process.env.AzureWebJobsStorage);
    const container = service.getContainerClient(CONTAINER);
    await container.createIfNotExists();
    const data = JSON.stringify(record, null, 2);
    await container.getBlockBlobClient(blobName).upload(data, Buffer.byteLength(data), {
      blobHTTPHeaders: { blobContentType: 'application/json' },
    });
    context.log(`Notification stored: ${CONTAINER}/${blobName}`);
    return { status: 200, jsonBody: { stored: `${CONTAINER}/${blobName}` } };
  },
});
