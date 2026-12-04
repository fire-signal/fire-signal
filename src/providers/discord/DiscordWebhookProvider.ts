import {
  BaseProvider,
  FSProviderContext,
  FSProviderResult,
  FSParsedUrl,
} from '../base/Provider';
import type { FSMessage } from '../../core/Message';
import { getHttpErrorDescription } from '../../utils/http-errors';
import { FS_USER_AGENT } from '../../version';

/**
 * Discord Webhook Provider.
 *
 * URL Format: discord://webhookId/webhookToken
 *
 * Query params:
 *  - avatar_url: URL to avatar image
 *  - username: Bot username
 *  - tts: Text-to-speech (true/false)
 */
export class DiscordWebhookProvider extends BaseProvider {
  readonly id = 'discord';
  readonly schemas = ['discord'];

  parseUrl(raw: string): FSParsedUrl {
    const schema = this.extractSchema(raw);
    const afterSchema = raw.slice(`${schema}://`.length);
    const [pathPart, queryPart] = afterSchema.split('?');
    const segments = (pathPart ?? '').split('/').filter(Boolean);

    return {
      schema,
      hostname: segments[0],
      segments: segments.slice(1),
      path: segments.slice(1).join('/'),
      params: this.parseQueryParams(queryPart ?? ''),
      raw,
    };
  }

  async send(
    message: FSMessage,
    ctx: FSProviderContext
  ): Promise<FSProviderResult> {
    const { parsed } = ctx;
    const webhookId = parsed.hostname;
    const webhookToken = parsed.segments[0];

    if (!webhookId || !webhookToken) {
      return this.failure(
        new Error(
          'Invalid Discord URL. Expected: discord://webhookId/webhookToken'
        )
      );
    }

    const webhookUrl = `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`;
    const embeds: unknown[] = [];
    let content = this.formatContent(message);

    if (message.actions && message.actions.length > 0) {
      const links = message.actions
        .map((action) => {
          const icon =
            action.style === 'danger'
              ? '🔴'
              : action.style === 'primary'
                ? '🔵'
                : '🔗';
          return `${icon} [${action.label}](${action.url})`;
        })
        .join('  ');

      embeds.push({
        title: message.title,
        description: message.body + '\n\n' + links,
        color: 0x5865f2, // Blurple
      });

      content = '';
    }

    const payload: Record<string, unknown> = {
      content: content || undefined,
    };

    if (embeds.length > 0) {
      payload.embeds = embeds;
    }

    const avatarUrl = this.getParam(parsed.params.avatar_url);
    const username = this.getParam(parsed.params.username);
    const tts = this.getParam(parsed.params.tts);

    if (avatarUrl) payload.avatar_url = avatarUrl;
    if (username) payload.username = username;
    if (tts === 'true') payload.tts = true;

    if (content && content.length > 2000) {
      return this.failure(
        new Error(
          `Discord content exceeds 2000 char limit (${content.length} chars)`
        )
      );
    }

    if (embeds.length > 0) {
      const description = (embeds[0] as { description?: string })
        .description as string;
      if (description && description.length > 4096) {
        return this.failure(
          new Error(
            `Discord embed description exceeds 4096 char limit (${description.length} chars)`
          )
        );
      }
    }

    try {
      // Check if we have attachments
      let httpResult: { response: Response; attempts: number };

      if (message.attachments && message.attachments.length > 0) {
        // Use multipart form-data for attachments
        const formData = new FormData();
        formData.append('payload_json', JSON.stringify(payload));

        for (let i = 0; i < message.attachments.length; i++) {
          const att = message.attachments[i];
          if (!att) continue;

          let blob: Blob;

          if (att.content) {
            // Content provided directly
            const buffer =
              typeof att.content === 'string'
                ? Buffer.from(att.content, 'base64')
                : att.content;
            blob = new Blob([buffer], { type: att.contentType });
          } else if (att.url) {
            // Fetch from URL
            const { response: fetchRes } = await this.httpFetch(att.url);
            blob = await fetchRes.blob();
          } else {
            continue;
          }

          formData.append(`files[${i}]`, blob, att.name ?? `file${i}`);
        }

        httpResult = await this.httpFetch(webhookUrl, {
          method: 'POST',
          headers: { 'User-Agent': FS_USER_AGENT },
          body: formData,
        });
      } else {
        // No attachments, use JSON
        httpResult = await this.httpFetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': FS_USER_AGENT,
          },
          body: JSON.stringify(payload),
        });
      }

      const { response, attempts } = httpResult;

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        const errorDetails = text.trim() || response.statusText || '';
        const errorDesc = getHttpErrorDescription(
          response.status,
          errorDetails
        );
        return this.failure(
          new Error(`Discord: ${errorDesc}`),
          {
            status: response.status,
            statusText: response.statusText,
            text,
          },
          attempts
        );
      }

      return this.success({ status: response.status }, attempts);
    } catch (error) {
      return this.failure(
        error instanceof Error ? error : new Error(String(error))
      );
    }
  }

  private formatContent(message: FSMessage): string {
    if (message.title) return `**${message.title}**\n${message.body}`;
    return message.body;
  }
}
