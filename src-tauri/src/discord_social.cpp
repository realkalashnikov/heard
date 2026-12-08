#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#define HEARD_DISCORD_EXPORT extern "C" __declspec(dllexport)
#define HEARD_DISCORD_CALL __cdecl
#else
#define HEARD_DISCORD_EXPORT extern "C" __attribute__((visibility("default")))
#define HEARD_DISCORD_CALL
#endif

#ifdef __APPLE__
#include <TargetConditionals.h>
#endif

#include <algorithm>
#include <memory>
#include <optional>
#include <string>

#define DISCORDPP_IMPLEMENTATION
#include <discordpp.h>
#include "../../packages/discord/native/activity.h"

namespace {
uint64_t appId = 0, generation = 0;
enum class Publication : int { Idle, Sending, Accepted, Rejected };
Publication publication = Publication::Idle;
uint64_t publicationId = 0;
std::unique_ptr<discordpp::Client> client;
std::string refreshToken, accessToken, pendingError, committedToken;
std::string title, artist, album, cover, userProfile;
int64_t started = 0, ends = 0;
bool ready = false, refreshing = false, active = false;
bool retriedClose = false, tokenRevoked = false;

#if defined(__ANDROID__) || (defined(__APPLE__) && TARGET_OS_IPHONE)
constexpr const char* kRedirectConfigHint = "discord-<AppID>:/authorize/callback";
#else
constexpr const char* kRedirectConfigHint = "http://127.0.0.1/callback";
#endif

bool ensureSdkLoaded() {
#ifdef _WIN32
  if (GetModuleHandleW(L"discord_partner_sdk.dll") || LoadLibraryW(L"discord_partner_sdk.dll")) {
    return true;
  }
  wchar_t exePath[MAX_PATH]{};
  DWORD len = GetModuleFileNameW(nullptr, exePath, MAX_PATH);
  if (len > 0 && len < MAX_PATH) {
    std::wstring base(exePath, len);
    const auto slash = base.find_last_of(L"\\/");
    if (slash != std::wstring::npos) {
      base.resize(slash + 1);
      for (const wchar_t* suffix : {L"discord_partner_sdk.dll", L"resources\\discord_partner_sdk.dll"}) {
        std::wstring candidate = base + suffix;
        if (LoadLibraryExW(candidate.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH)) {
          return true;
        }
      }
    }
  }
  return false;
#else
  return true;
#endif
}

using heard::clean;

void fail(const std::string& message) {
  pendingError = message;
  active = false;
  ready = false;
}

void publish() {
  if (!client || !ready) return;
  const auto id = ++publicationId;
  if (title.empty()) {
    publication = Publication::Idle;
    client->ClearRichPresence();
    return;
  }
  auto activity = heard::listening(title, artist, album, cover, started, ends);
  const bool hasCover = !cover.empty();
  publication = Publication::Sending;
  auto acknowledge = [id](const discordpp::ClientResult& result) {
    if (ready && id == publicationId) {
      publication = result.Successful() ? Publication::Accepted : Publication::Rejected;
    }
  };
  client->UpdateRichPresence(activity, [activity, id, hasCover, acknowledge](discordpp::ClientResult result) mutable {
    if (!client || !ready || id != publicationId) return;
    if (!result.Successful() && hasCover && heard::unresolvedAsset(result)) {
      activity.SetAssets(std::nullopt);
      client->UpdateRichPresence(std::move(activity), acknowledge);
    } else {
      acknowledge(result);
    }
  });
}

void authorize(uint64_t);
void connectToken(const std::string&, uint64_t);

void refresh(uint64_t current) {
  if (!client || current != generation || refreshing || refreshToken.empty()) return;
  refreshing = true;
  client->RefreshToken(appId, refreshToken, [current](auto result, auto access, auto nextRefresh, auto, auto, auto) {
    if (!client || current != generation) return;
    refreshing = false;
    if (!result.Successful() || access.empty()) {
      if (result.Type() == discordpp::ErrorType::HTTPError &&
          (result.Error() == "invalid_grant" || result.ResponseBody().find("\"invalid_grant\"") != std::string::npos)) {
        refreshToken.clear();
        committedToken.clear();
        accessToken.clear();
        tokenRevoked = true;
        fail("Autorização expirada ou revogada. Clique em Autorizar novamente.");
      } else {
        fail("Falha temporária ao renovar Discord. A autorização foi preservada.");
      }
      return;
    }
    tokenRevoked = false;
    accessToken = std::move(access);
    if (!nextRefresh.empty()) refreshToken = std::move(nextRefresh);
    connectToken(accessToken, current);
  });
}

void connectToken(const std::string& token, uint64_t current) {
  if (!client || current != generation) return;
  client->UpdateToken(discordpp::AuthorizationTokenType::Bearer, token, [current](discordpp::ClientResult result) {
    if (!client || current != generation) return;
    if (!result.Successful()) {
      fail("Discord recusou a autorização. Tente reconectar.");
      return;
    }
    // Refreshing a healthy connection only replaces its token. Let the SDK finish
    // reconnecting after a network interruption instead of opening another session.
    const auto status = client->GetStatus();
    if (status == discordpp::Client::Status::Disconnected || status == discordpp::Client::Status::Disconnecting) {
      client->Connect();
    }
  });
}

void authorize(uint64_t current) {
  if (!client || current != generation) return;
  auto verifier = client->CreateAuthorizationCodeVerifier();
  discordpp::AuthorizationArgs args;
  args.SetClientId(appId);
  args.SetScopes(discordpp::Client::GetDefaultPresenceScopes());
  args.SetCodeChallenge(verifier.Challenge());
  client->Authorize(std::move(args), [current, verifier](auto result, std::string code, std::string redirect) {
    if (!client || current != generation) return;
    if (!result.Successful() || code.empty() || redirect.empty()) {
      const auto detail = result.Error();
      if (detail == "invalid_scope") {
        fail("OAuth2 Discord recusado (invalid_scope). Ative o Discord Social SDK neste app no Developer Portal (Getting Started → Enable Social SDK).");
      } else if (!detail.empty()) {
        fail(std::string("OAuth2 Discord recusado (") + detail + "). Ative Public Client e " + kRedirectConfigHint + " no portal do app.");
      } else {
        fail(std::string("Autorização Discord cancelada ou bloqueada. Verifique Public Client e redirect ") + kRedirectConfigHint + " no portal.");
      }
      return;
    }
    client->GetToken(appId, code, verifier.Verifier(), redirect, [current](auto exchangeResult, auto access, auto refreshValue, auto, auto, auto) {
      if (!client || current != generation) return;
      if (!exchangeResult.Successful() || access.empty() || refreshValue.empty()) {
        const auto detail = exchangeResult.Error();
        if (!detail.empty()) {
          fail(std::string("OAuth2 Discord falhou (") + detail + "). Verifique Public Client e " + kRedirectConfigHint + ".");
        } else {
          fail(std::string("OAuth2 Discord falhou. Verifique Public Client e redirect ") + kRedirectConfigHint + ".");
        }
        return;
      }
      tokenRevoked = false;
      accessToken = std::move(access);
      refreshToken = std::move(refreshValue);
      connectToken(accessToken, current);
    });
  });
}
} // namespace

HEARD_DISCORD_EXPORT void HEARD_DISCORD_CALL heard_discord_start(const char* applicationId, const char* savedToken, bool interactive) {
  if (active) return;
  if (!ensureSdkLoaded()) {
    fail("Biblioteca discord_partner_sdk não encontrada.");
    return;
  }
  try {
    appId = std::stoull(applicationId ? applicationId : "");
  } catch (...) {
    fail("Application ID Discord inválido.");
    return;
  }
  if (appId < 10000000000000000ULL || appId > 9999999999999999999ULL) {
    fail("Application ID Discord inválido.");
    return;
  }
  pendingError.clear();
  ready = false;
  refreshing = false;
  retriedClose = false;
  tokenRevoked = false;
  active = true;
  refreshToken = !interactive && savedToken ? savedToken : "";
  committedToken = refreshToken;
  accessToken.clear();
  client = std::make_unique<discordpp::Client>();
  client->SetApplicationId(appId);
  const auto current = ++generation;
  client->SetStatusChangedCallback([current](auto status, auto error, int32_t) {
    if (!client || current != generation) return;
    ready = status == discordpp::Client::Status::Ready;
    if (!ready) {
      ++publicationId;
      publication = Publication::Idle;
    }
    if (ready) {
      retriedClose = false;
      userProfile.clear();
      if (auto me = client->GetCurrentUserV2()) {
        const auto disp = clean(me->DisplayName(), 80);
        const auto uname = clean(me->Username(), 64);
        const auto avatar = me->AvatarUrl(
            discordpp::UserHandle::AvatarType::Png,
            discordpp::UserHandle::AvatarType::Png);
        userProfile = disp + "\n" + uname + "\n" + avatar;
      }
      publish();
    } else if (status != discordpp::Client::Status::Disconnected) {
      return;
    } else if (error == discordpp::Client::Error::UnexpectedClose) {
      if (!refreshing && !refreshToken.empty() && !retriedClose) {
        retriedClose = true;
        refresh(current);
      } else {
        fail("Conexão Discord encerrada. Clique em Autorizar novamente.");
      }
    } else if (error == discordpp::Client::Error::ConnectionFailed ||
               error == discordpp::Client::Error::ConnectionCanceled) {
      fail("Não foi possível conectar ao Discord. Verifique sua conexão.");
    }
  });
  client->SetTokenExpirationCallback([current] { refresh(current); });
  if (interactive) {
    authorize(current);
  } else if (!refreshToken.empty()) {
    refresh(current);
  } else {
    fail("Autorize o Discord em Integrações para exibir sua presença.");
  }
}

HEARD_DISCORD_EXPORT void HEARD_DISCORD_CALL heard_discord_stop() {
  ++generation;
  ++publicationId;
  publication = Publication::Idle;
  const bool wasReady = ready;
  active = false;
  ready = false;
  refreshing = false;
  retriedClose = false;
  tokenRevoked = false;
  title.clear();
  artist.clear();
  album.clear();
  cover.clear();
  userProfile.clear();
  started = 0;
  ends = 0;
  accessToken.clear();
  refreshToken.clear();
  committedToken.clear();
  pendingError.clear();
  if (client) {
    client->AbortAuthorize();
    if (wasReady) client->ClearRichPresence();
    client->Disconnect();
    client.reset();
  }
}

HEARD_DISCORD_EXPORT void HEARD_DISCORD_CALL heard_discord_set_activity(const char* song, const char* by, const char* record, const char* image, int64_t start, int64_t end) {
  title = clean(song ? song : "", 128);
  artist = clean(by ? by : "", 128);
  album = clean(record ? record : "", 128);
  cover = image ? image : "";
  if (cover.rfind("https://", 0) != 0 || cover.size() > 2048) cover.clear();
  started = start;
  ends = end;
  publish();
}

HEARD_DISCORD_EXPORT const char* HEARD_DISCORD_CALL heard_discord_refresh_token() {
  if (!refreshToken.empty() && refreshToken != committedToken) committedToken = refreshToken;
  return committedToken.c_str();
}

HEARD_DISCORD_EXPORT bool HEARD_DISCORD_CALL heard_discord_token_revoked() {
  return tokenRevoked;
}

HEARD_DISCORD_EXPORT const char* HEARD_DISCORD_CALL heard_discord_error() {
  return pendingError.c_str();
}

HEARD_DISCORD_EXPORT bool HEARD_DISCORD_CALL heard_discord_ready() {
  return ready;
}

HEARD_DISCORD_EXPORT int HEARD_DISCORD_CALL heard_discord_publication() {
  return static_cast<int>(publication);
}

HEARD_DISCORD_EXPORT const char* HEARD_DISCORD_CALL heard_discord_user() {
  return userProfile.c_str();
}

HEARD_DISCORD_EXPORT void HEARD_DISCORD_CALL heard_discord_poll() {
  if (client) discordpp::RunCallbacks();
}
