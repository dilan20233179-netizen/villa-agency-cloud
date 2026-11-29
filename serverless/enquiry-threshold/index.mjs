// AWS Lambda: KandyHomes enquiry-threshold notifier
// Triggered (via its Function URL) by the Viewing & Enquiry Service when a property
// receives more than 10 enquiries. Writes a JSON notification record to Amazon S3.
// Runtime: Node.js 20.x (the AWS SDK v3 is already included in the runtime).
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

const s3 = new S3Client({});
const BUCKET = process.env.BUCKET_NAME;
const API_KEY = process.env.API_KEY; // shared secret so only our service can call the function

export const handler = async (event) => {
  const headers = event.headers || {};
  if (API_KEY && headers['x-api-key'] !== API_KEY) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
  }
  let body;
  try {
    body = typeof event.body === 'string'
      ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body)
      : event;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }
  const { property_id, agent_id, timestamp, total_enquiries } = body;
  if (!property_id || !total_enquiries) {
    return { statusCode: 400, body: JSON.stringify({ error: 'property_id and total_enquiries are required' }) };
  }
  const record = {
    property_id,
    agent_id: agent_id ?? null,
    timestamp: timestamp || new Date().toISOString(),
    total_enquiries,
    message: `Property ${property_id} has received ${total_enquiries} enquiries. Assigned agent ${agent_id ?? 'unassigned'} should follow up.`,
  };
  const key = `notifications/property-${property_id}/${record.timestamp.replace(/[:.]/g, '-')}.json`;
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: JSON.stringify(record, null, 2),
    ContentType: 'application/json',
    ServerSideEncryption: 'AES256',
  }));
  console.log('Notification written to', `s3://${BUCKET}/${key}`);
  return { statusCode: 200, body: JSON.stringify({ stored: `s3://${BUCKET}/${key}` }) };
};
