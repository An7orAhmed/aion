# YouTube upload
Checked 2026-12-27 on developers.google.com/youtube/data and support.google.com/cloud/answer/15549945
- Since 2026-11-02 uploads from unverified API projects are no longer locked to private. Older help pages still say so.
- videos.insert has its own quota: 100 uploads per day per project. Max file 256 GiB.
- privacyStatus defaults to public when left out, so always set it.
- OAuth user type Personal: only the Google account that made the project, no verification, no 7 day token expiry. Cannot be changed later. Testing mode tokens end after 7 days.
- Tags: 500 characters in total. Flags to set: selfDeclaredMadeForKids, containsSyntheticMedia.
- AION uploads with the youtube app (apps/youtube), setup link: console.cloud.google.com/auth/overview/personal

# YouTube money rules for AI videos
Checked 2026-12-28 on support.google.com/youtube/answer/1311392 (monetization), 14328491 (AI label), 6162278 (ads)
- AI videos may earn. Not allowed: generic or template content that looks mass produced without the creator's own insight ("inauthentic content"), slideshows or scrolling text with little narrative, the same story again and again.
- Allowed: same intro and outro, a series with the same characters, when each video has its own story, focus or concept.
- Reused content fails even with permission or free license when little own work is added. One bad group of videos can take money from the whole channel.
- Reviewers look at main theme, most viewed, newest, most watch time, titles, thumbnails, descriptions and the About section.
- AI label needed: realistic real person, real place or event, scene that did not happen, AI music as the main focus. Not needed: animation, unreal content, help with script, title, thumbnail, captions, own cloned voice.
- The label alone does not limit audience or income. Hiding it again and again can remove videos or end the Partner Program.
