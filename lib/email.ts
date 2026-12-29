// @/lib/email.ts - Updated with HTML content handling
import { Resend } from 'resend';
import { getEnvironmentVariable } from './utils';
import { getAssignmentTemplates } from "./assignmentTemplateStore";
import { renderNotice } from "./assignmentTemplates";

const resend = new Resend(process.env.RESEND_API_KEY);

// Helper function to strip HTML tags (server-side safe)
const stripHtmlTags = (html: string): string => {
  if (!html || typeof html !== 'string') return '';
  
  // Remove HTML tags using regex (server-safe approach)
  const stripped = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '') // Remove script tags completely
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')   // Remove style tags completely
    .replace(/<[^>]*>/g, '') // Remove all other HTML tags
    .replace(/&nbsp;/gi, ' ') // Replace &nbsp; with regular space
    .replace(/&amp;/gi, '&')  // Replace &amp; with &
    .replace(/&lt;/gi, '<')   // Replace &lt; with <
    .replace(/&gt;/gi, '>')   // Replace &gt; with >
    .replace(/&quot;/gi, '"') // Replace &quot; with "
    .replace(/&#39;/gi, "'")  // Replace &#39; with '
    .replace(/&#x27;/gi, "'") // Replace &#x27; with '
    .replace(/&hellip;/gi, '...') // Replace &hellip; with ...
    .replace(/\s+/g, ' ')     // Replace multiple whitespace with single space
    .trim();
  
  return stripped;
};

// Helper function to truncate text to a specific length
const truncateText = (text: string, maxLength: number = 300): string => {
  if (!text || text.length <= maxLength) return text;
  
  // Try to break at a word boundary
  const truncated = text.substring(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');
  
  if (lastSpace > maxLength * 0.8) {
    return truncated.substring(0, lastSpace) + '...';
  }
  
  return truncated + '...';
};

export async function sendProjectMention(email: string, actor: string, path: string, id: string) {
  const link = new URL(path, getEnvironmentVariable("APP_ORIGIN")).href;
  const { mention } = await getAssignmentTemplates();
  const content = renderNotice("mention", mention, { actor: actor.replace(/[\r\n]+/g, " ").slice(0, 120) }, { link });
  const { error } = await resend.emails.send({
    from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
    to: email, ...content,
  }, { idempotencyKey: "project-mention/" + id });
  if (error) throw error;
}

export async function sendLoginCode(email: string, code: string) {
  const { login } = await getAssignmentTemplates();
  const { error } = await resend.emails.send({
    from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
    to: email, ...renderNotice("login", login, {}, { code }),
  });
  if (error) throw error;
}

export async function sendVerificationEmail(email: string, code: string) {
  const { verification } = await getAssignmentTemplates();
  const { error } = await resend.emails.send({
    from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
    to: email, ...renderNotice("verification", verification, {}, { code }),
  });
  if (error) throw new Error("Failed to send verification email");
}

export async function NOtifyAdminuser({
  email, 
  name: sender, 
  username, 
  title, 
  description
}: {
  email: string;
  username: string;
  name: string;
  title: string;
  description: string;
}) {
  // Process the description to handle HTML content
  const plainDescription = stripHtmlTags(description);
  const truncatedDescription = truncateText(plainDescription, 250);
  
  const { task } = await getAssignmentTemplates();
  const { data, error } = await resend.emails.send({
    from: "lunadynamic <newtasks@lunadynamic.com>",
    to: [email],
    ...renderNotice("task", task, { name: username, sender, title, description: truncatedDescription }),
    headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });
  if (error) throw error;
  return data;
}

// Updated function for multiple users
export async function notifyMultipleUsers(notifications: Array<{
  email: string;
  username: string; 
  title: string;
  description: string;
  sender: string;
}>) {
  if (!notifications || notifications.length === 0) {
    return { successful: 0, failed: 0 };
  }

  let successful = 0;
  let failed = 0;

  for (const notification of notifications) {
    try {
      // Process HTML content for each notification
      const plainDescription = stripHtmlTags(notification.description);
      const truncatedDescription = truncateText(plainDescription, 250);

      await NOtifyAdminuser({
        email: notification.email,
        username: notification.username,
        name: notification.sender,
        title: notification.title,
        description: truncatedDescription // Use processed description
      });
      
      successful++;
    } catch (error) {
      failed++;
    }
    
    // Add delay between emails to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  return { successful, failed };
}


// Utility function to validate if content contains HTML
export function containsHtml(content: string): boolean {
  if (!content) return false;
  
  // Check for common HTML tags
  const htmlTagRegex = /<[^>]*>/;
  return htmlTagRegex.test(content);
}


// Utility function to get content preview for emails
export function getEmailContentPreview(htmlContent: string, maxLength: number = 200): string {
  const plainText = stripHtmlTags(htmlContent);
  return truncateText(plainText, maxLength);
}


// 
export async function SendPWDResetEmail({token, email, name}:{token:string, email:string, name:string}){
  const { reset } = await getAssignmentTemplates();
  const link = new URL("/auth/reset-password", getEnvironmentVariable("APP_ORIGIN"));
  link.searchParams.set("token", token);
  const { data, error } = await resend.emails.send({
    from: "lunadynamic <reset-password@lunadynamic.com>",
    to: [email], ...renderNotice("reset", reset, { name }, { link: link.href }),
  });
  if (error) throw error;
  return data;
}

export async function sendPasswordChangedEmail({ email, name }: { email: string; name: string }) {
  const { changed } = await getAssignmentTemplates();
  const { data, error } = await resend.emails.send({
    from: "lunadynamic <reset-password@lunadynamic.com>",
    to: [email], ...renderNotice("changed", changed, { name }),
  });
  if (error) throw error;
  return data;
}

// Export utility functions for use in other parts of the application
export { stripHtmlTags, truncateText };