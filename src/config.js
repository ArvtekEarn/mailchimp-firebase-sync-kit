// Same environment variable names as the extension's params (what `firebase ext:export` writes to the .env).
// Kit change: the extension's defaults apply when a variable is missing (fresh installs, hand-written .env).
const env = process.env;
const or = (value, fallback) => (value === undefined || value === "" ? fallback : value);

module.exports = {
  location: env.LOCATION || env.FUNCTION_DEFAULT_REGION,
  mailchimpOAuthToken: env.MAILCHIMP_API_KEY,
  mailchimpAudienceId: env.MAILCHIMP_AUDIENCE_ID,
  mailchimpContactStatus: or(env.MAILCHIMP_CONTACT_STATUS, "subscribed"),
  mailchimpMemberTagsWatchPath: or(env.MAILCHIMP_MEMBER_TAGS_WATCH_PATH, "_unused_"),
  mailchimpMemberTags: or(env.MAILCHIMP_MEMBER_TAGS_CONFIG, "{}"),
  mailchimpMergeFieldWatchPath: or(env.MAILCHIMP_MERGE_FIELDS_WATCH_PATH, "_unused_"),
  mailchimpMergeField: or(env.MAILCHIMP_MERGE_FIELDS_CONFIG, "{}"),
  mailchimpMemberEventsWatchPath: or(env.MAILCHIMP_MEMBER_EVENTS_WATCH_PATH, "_unused_"),
  mailchimpMemberEvents: or(env.MAILCHIMP_MEMBER_EVENTS_CONFIG, "{}"),
  mailchimpRetryAttempts: or(env.MAILCHIMP_RETRY_ATTEMPTS, "2"),
};
