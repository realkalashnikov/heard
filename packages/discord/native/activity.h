#pragma once
#include <algorithm>
#include <optional>
#include <string>
#include <discordpp.h>

namespace heard {
inline std::string clean(std::string value, size_t limit) {
  value.erase(std::remove_if(value.begin(), value.end(), [](unsigned char c) {
    return c < 0x20 || c == 0x7f;
  }), value.end());
  if (value.size() > limit) {
    while (limit && (static_cast<unsigned char>(value[limit]) & 0xc0) == 0x80) --limit;
    value.resize(limit);
  }
  return value;
}

inline std::string field(const std::string& text) {
  auto result = clean(text, 128);
  if (result.size() == 1) result.push_back(' ');
  return result;
}

inline discordpp::Activity listening(const std::string& title, const std::string& artist,
    const std::string& album, const std::string& cover, int64_t start, int64_t end) {
  discordpp::Activity activity;
  activity.SetType(discordpp::ActivityTypes::Listening);
  activity.SetStatusDisplayType(discordpp::StatusDisplayTypes::Details);
  activity.SetDetails(field(title));
  const auto byline = artist.empty() ? album : artist + (album.empty() ? "" : " · " + album);
  if (!byline.empty()) activity.SetState(field(byline));
  if (start > 0) {
    discordpp::ActivityTimestamps time;
    time.SetStart(static_cast<uint64_t>(start) * 1000);
    if (end > start) time.SetEnd(static_cast<uint64_t>(end) * 1000);
    activity.SetTimestamps(time);
  }
  if (!cover.empty()) {
    discordpp::ActivityAssets assets;
    assets.SetLargeImage(cover);
    if (!album.empty()) assets.SetLargeText(field(album));
    activity.SetAssets(assets);
  }
  return activity;
}

inline bool unresolvedAsset(const discordpp::ClientResult& result) {
  const auto error = result.ToString();
  return error.find("Unable to resolve large image asset:") != std::string::npos ||
         error.find("Unable to resolve small image asset:") != std::string::npos;
}
} // namespace heard
