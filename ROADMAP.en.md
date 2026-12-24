# VersaDown roadmap

[中文](ROADMAP.md) · [English](ROADMAP.en.md)

These two directions are under consideration. Release versions and dates are still open.

## Community-developed cloud drive plugins

Developers will be able to add support for new providers through plugins. Users can install a plugin in VD and access the provider from **My cloud drives**.

- Provide a plugin interface, documentation, and an example covering account authorization, file listing, and downloads.
- Let plugins declare supported operations and required permissions. Before installation, show users where the plugin comes from, what data it can access, and what it can do.
- Allow developers to update plugins independently when a provider changes its API.

## Service mode and remote downloads

Connect VD to aria2 running on another server and send downloads to that server. For example, start a download on a laptop and save the file directly to a home NAS. The server can keep downloading after the laptop shuts down.

- Add a server, test the connection, and choose the target server and remote folder before submitting a task.
- View progress, speeds, and errors by server. Pause, resume, or cancel remote tasks.
- Identify the server handling each task. Refresh task status after reconnecting to avoid submitting the same download twice.

Share use cases in [upstream Issues](https://github.com/liuwenhuan/versadown/issues). Tell us which provider and operations you need or how you would like to manage remote downloads. Omit credentials, access tokens, and private links.
