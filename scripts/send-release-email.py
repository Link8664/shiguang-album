#!/usr/bin/env python3
"""Send a Chinese GitHub Release notification email via SMTP (STARTTLS or SSL)."""

from __future__ import annotations

import html
import os
import smtplib
import ssl
import sys
from email.header import Header
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"Missing required environment variable: {name}")
    return value


def build_message() -> tuple[MIMEMultipart, list[str]]:
    version = required_env("RELEASE_VERSION")
    tag = required_env("RELEASE_TAG")
    release_url = required_env("RELEASE_URL")
    apk_name = required_env("APK_NAME")
    apk_url = required_env("APK_URL")
    apk_sha256 = required_env("APK_SHA256")
    apk_size = os.environ.get("APK_SIZE", "").strip()
    src_name = required_env("SOURCE_NAME")
    src_url = required_env("SOURCE_URL")
    src_sha256 = required_env("SOURCE_SHA256")
    src_size = os.environ.get("SOURCE_SIZE", "").strip()
    notes = os.environ.get("RELEASE_NOTES", "").strip()

    smtp_user = required_env("SMTP_USER")
    mail_from = os.environ.get("NOTIFY_EMAIL_FROM", "").strip() or smtp_user
    recipients = [addr.strip() for addr in required_env("NOTIFY_EMAIL_TO").split(",") if addr.strip()]
    if not recipients:
        raise SystemExit("NOTIFY_EMAIL_TO contains no valid recipients")

    subject = f"拾光 Android {version} 已发布（{tag}）"

    notes_plain = f"\n更新说明：\n{notes}\n" if notes else ""
    apk_size_label = f"（{apk_size}）" if apk_size else ""
    src_size_label = f"（{src_size}）" if src_size else ""

    text_body = (
        f"拾光 Android {version}（{tag}）已通过 GitHub Actions 自动构建并正式发布。\n"
        f"{notes_plain}\n"
        f"Release 页面：{release_url}\n\n"
        f"1. 签名 APK：{apk_name}{apk_size_label}\n"
        f"   下载链接：{apk_url}\n"
        f"   SHA-256：{apk_sha256}\n\n"
        f"2. 源码 ZIP：{src_name}{src_size_label}\n"
        f"   下载链接：{src_url}\n"
        f"   SHA-256：{src_sha256}\n\n"
        "提示：仓库为私有仓库，下载前请先登录有访问权限的 GitHub 账号。"
        "签名 APK 沿用原发布证书，可直接覆盖安装此前的拾光安卓版本。\n"
    )

    notes_html = ""
    if notes:
        escaped_notes = "<br>".join(html.escape(line) for line in notes.splitlines())
        notes_html = (
            "<div style='margin:16px 0;padding:12px 14px;background:#f7f5f0;"
            "border-radius:10px;color:#2c2a27;line-height:1.6;'>"
            f"<strong>更新说明</strong><br>{escaped_notes}</div>"
        )

    html_body = f"""<!doctype html>
<html lang="zh-CN">
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2328;line-height:1.6;margin:0;padding:20px;background:#faf9f6;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e6e2d8;border-radius:14px;padding:24px;">
    <h2 style="margin:0 0 8px;font-size:20px;">拾光 Android {html.escape(version)} 已发布</h2>
    <p style="margin:0 0 12px;color:#57606a;font-size:14px;">版本标签：<code>{html.escape(tag)}</code> · GitHub Actions 自动构建签名</p>
    {notes_html}
    <p style="margin:14px 0;">
      <a href="{html.escape(release_url)}" style="display:inline-block;padding:10px 16px;background:#bb461b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">打开 GitHub Release</a>
    </p>
    <div style="margin:16px 0;padding:14px;border:1px solid #ece8df;border-radius:10px;">
      <p style="margin:0 0 10px;">
        <strong>签名 APK</strong>：{html.escape(apk_name)}{html.escape(apk_size_label)}<br>
        <a href="{html.escape(apk_url)}">{html.escape(apk_url)}</a><br>
        <span style="font-size:12px;color:#6e7781;word-break:break-all;">SHA-256: {html.escape(apk_sha256)}</span>
      </p>
      <p style="margin:0;">
        <strong>源码 ZIP</strong>：{html.escape(src_name)}{html.escape(src_size_label)}<br>
        <a href="{html.escape(src_url)}">{html.escape(src_url)}</a><br>
        <span style="font-size:12px;color:#6e7781;word-break:break-all;">SHA-256: {html.escape(src_sha256)}</span>
      </p>
    </div>
    <p style="margin:14px 0 0;font-size:13px;color:#57606a;">
      提示：仓库为私有仓库，下载前请先登录有访问权限的 GitHub 账号。签名 APK 沿用原发布证书，可直接覆盖安装此前的拾光安卓版本。
    </p>
  </div>
</body>
</html>
"""

    msg = MIMEMultipart("alternative")
    msg["Subject"] = str(Header(subject, "utf-8"))
    msg["From"] = formataddr((str(Header("拾光发布通知", "utf-8")), mail_from))
    msg["To"] = ", ".join(recipients)
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))
    return msg, recipients


def main() -> int:
    msg, recipients = build_message()
    if "--dry-run" in sys.argv:
        print(msg.as_string())
        return 0

    host = required_env("SMTP_HOST")
    port = int(os.environ.get("SMTP_PORT", "465").strip() or "465")
    user = required_env("SMTP_USER")
    password = required_env("SMTP_PASS")
    mail_from = os.environ.get("NOTIFY_EMAIL_FROM", "").strip() or user
    context = ssl.create_default_context()

    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=30, context=context) as client:
            client.login(user, password)
            client.sendmail(mail_from, recipients, msg.as_string())
    else:
        with smtplib.SMTP(host, port, timeout=30) as client:
            client.ehlo()
            client.starttls(context=context)
            client.ehlo()
            client.login(user, password)
            client.sendmail(mail_from, recipients, msg.as_string())

    print(f"Release notification email sent to {len(recipients)} recipient(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
