import { describe, expect, it } from "vitest";
import { redactUrlCredentials, stripRepositoryUrlCredentials } from "./repository-url";

// Made-up sign-in details, built from parts so no line reads as a credential.
const TOKEN = ["fake", "token", "0000"].join("-");
const USER = "someone";

describe("stripRepositoryUrlCredentials", () => {
  it.each([
    ["https with user and token", `https://${USER}:${TOKEN}@git.example.test/team/game.git`, "https://git.example.test/team/game.git", true],
    ["https with a token only", `https://${TOKEN}@git.example.test/team/game.git`, "https://git.example.test/team/game.git", true],
    ["percent-encoded user part", `https://${USER}%40example.test:${TOKEN}%2F@git.example.test/team/game.git`, "https://git.example.test/team/game.git", true],
    ["an @ inside the token", `https://${USER}:${TOKEN}@x@git.example.test/team/game.git`, "https://git.example.test/team/game.git", true],
    ["uppercase scheme, kept as typed", `HTTPS://${USER}:${TOKEN}@Git.Example.test/Team/Game.git`, "HTTPS://Git.Example.test/Team/Game.git", true],
    ["plain http", `http://${TOKEN}@git.example.test/team/game.git`, "http://git.example.test/team/game.git", true],
    ["a port", `https://${USER}:${TOKEN}@git.example.test:8443/team/game.git`, "https://git.example.test:8443/team/game.git", true],
    ["an IPv6 host", `https://${USER}:${TOKEN}@[2001:db8::1]:8443/team/game.git`, "https://[2001:db8::1]:8443/team/game.git", true],
    ["query and fragment kept", `https://${TOKEN}@git.example.test/team/game.git?ref=main#top`, "https://git.example.test/team/game.git?ref=main#top", true],
    ["no path", `https://${USER}:${TOKEN}@git.example.test`, "https://git.example.test", true],
    ["surrounding spaces", `  https://${USER}:${TOKEN}@git.example.test/team/game.git  `, "https://git.example.test/team/game.git", true],
    ["ssh:// password removed, user name kept", `ssh://git:${TOKEN}@git.example.test:22/team/game.git`, "ssh://git@git.example.test:22/team/game.git", true],
    ["ssh:// user name alone", "ssh://git@git.example.test/team/game.git", "ssh://git@git.example.test/team/game.git", false],
    ["scp-like remote", "git@git.example.test:team/game.git", "git@git.example.test:team/game.git", false],
    ["already clean", "https://git.example.test/team/game.git", "https://git.example.test/team/game.git", false],
    ["clean with spaces", " https://git.example.test/team/game.git\t", "https://git.example.test/team/game.git", false],
    ["an @ only in the path", "https://git.example.test/@team/game.git", "https://git.example.test/@team/game.git", false],
    ["no host after the @", `https://${USER}:${TOKEN}@`, `https://${USER}:${TOKEN}@`, false],
    ["not an address", "team/game", "team/game", false],
    ["empty", "", "", false],
    ["file://", "file:///Users/someone/game.git", "file:///Users/someone/game.git", false],
    ["local path", "/Users/someone/game.git", "/Users/someone/game.git", false],
  ])("%s", (_case, raw, url, removed) => {
    expect(stripRepositoryUrlCredentials(raw)).toEqual({ url, removed });
  });
});

describe("redactUrlCredentials", () => {
  it("cleans every address in a message and leaves the rest of the text", () => {
    const text = `Could not reach https://${USER}:${TOKEN}@git.example.test/team/game.git (or http://${TOKEN}@mirror.example.test/x), from ssh://git:${TOKEN}@git.example.test/y.`;
    expect(redactUrlCredentials(text)).toBe(
      "Could not reach https://git.example.test/team/game.git (or http://mirror.example.test/x), from ssh://git@git.example.test/y.",
    );
  });

  it("cleans an address with no host after the sign-in details", () => {
    expect(redactUrlCredentials(`Invalid repository URL: https://${USER}:${TOKEN}@`)).toBe("Invalid repository URL: https://");
  });

  it("leaves a message with no sign-in details unchanged", () => {
    expect(redactUrlCredentials("Push to https://git.example.test/team/game.git failed for git@host:team/game.git."))
      .toBe("Push to https://git.example.test/team/game.git failed for git@host:team/game.git.");
  });
});
