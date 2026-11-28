#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <algorithm>
#include <memory>
#include <string>
#define DISCORDPP_IMPLEMENTATION
#include <discordpp.h>

namespace {
uint64_t appId = 0, generation = 0;
std::unique_ptr<discordpp::Client> client;
std::wstring refreshToken, accessToken, pendingError, committedToken;
std::wstring title, artist, album, cover, userProfile;
int64_t started = 0, ends = 0;
bool ready = false, refreshing = false, active = false;
bool interactiveAuth = false, retriedClose = false, tokenRevoked = false;

bool ensureSdkLoaded() {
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
}

std::wstring utf8(const std::string& value) {
  if (value.empty()) return {};
  int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
  if (!count) return {};
  std::wstring result(count, L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), count);
  return result;
}

std::string narrow(const std::wstring& value) {
  if (value.empty()) return {};
  int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
  if (!count) return {};
  std::string result(count, '\0');
  WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), count, nullptr, nullptr);
  return result;
}

std::wstring clean(std::wstring value, size_t max) {
  value.erase(std::remove_if(value.begin(), value.end(), [](wchar_t c) { return c < 0x20 || c == 0x7f; }), value.end());
  if (value.size() > max) value.resize(max);
  return value;
}

void fail(const std::wstring& message) {
  pendingError = message;
  active = false;
  ready = false;
}

void publish() {
  if (!client || !ready) return;
  if (title.empty()) {
    client->ClearRichPresence();
    return;
  }
  discordpp::Activity activity;
  activity.SetType(discordpp::ActivityTypes::Listening);
  activity.SetDetails(narrow(clean(title, 128)));
  const auto byline = artist.empty() ? album : artist + (album.empty() ? L"" : L" · " + album);
  if (!byline.empty()) activity.SetState(narrow(clean(byline, 128)));
  if (started > 0) {
    discordpp::ActivityTimestamps time;
    time.SetStart(static_cast<uint64_t>(started) * 1000);
    if (ends > started) time.SetEnd(static_cast<uint64_t>(ends) * 1000);
    activity.SetTimestamps(std::optional<discordpp::ActivityTimestamps>(time));
  }
  const bool hasCover = !cover.empty();
  if (hasCover) {
    discordpp::ActivityAssets assets;
    assets.SetLargeImage(narrow(cover));
    if (!album.empty()) assets.SetLargeText(narrow(clean(album, 128)));
    activity.SetAssets(std::optional<discordpp::ActivityAssets>(assets));
  }
  const auto current = generation;
  client->UpdateRichPresence(activity, [activity, current, hasCover](discordpp::ClientResult result) mutable {
    if (!client || current != generation) return;
    if (!result.Successful() && hasCover &&
        (result.ToString().find("Unable to resolve large image asset:") != std::string::npos ||
         result.ToString().find("Unable to resolve small image asset:") != std::string::npos)) {
      activity.SetAssets(std::nullopt);
      client->UpdateRichPresence(std::move(activity), [](discordpp::ClientResult) {});
    }
  });
}

void authorize(uint64_t);
void connectToken(const std::string&, uint64_t);

void refresh(uint64_t current) {
  if (!client || current != generation || refreshing || refreshToken.empty()) return;
  refreshing = true;
  client->RefreshToken(appId, narrow(refreshToken), [current](auto result, auto access, auto nextRefresh, auto, auto, auto) {
    if (!client || current != generation) return;
    refreshing = false;
    if (!result.Successful() || access.empty()) {
      if (result.Type() == discordpp::ErrorType::HTTPError &&
          (result.Error() == "invalid_grant" || result.ResponseBody().find("\"invalid_grant\"") != std::string::npos)) {
        refreshToken.clear();
        committedToken.clear();
        accessToken.clear();
        tokenRevoked = true;
        if (interactiveAuth) {
          interactiveAuth = false;
          authorize(current);
        } else {
          fail(L"Autorização Discord expirada ou revogada. Clique em Reconectar.");
        }
      } else {
        fail(L"Falha temporária ao renovar Discord. A autorização foi preservada.");
      }
      return;
    }
    tokenRevoked = false;
    accessToken = utf8(access);
    if (!nextRefresh.empty()) refreshToken = utf8(nextRefresh);
    connectToken(access, current);
  });
}

void connectToken(const std::string& token, uint64_t current) {
  if (!client || current != generation) return;
  client->UpdateToken(discordpp::AuthorizationTokenType::Bearer, token, [current](discordpp::ClientResult result) {
    if (!client || current != generation) return;
    if (!result.Successful()) {
      fail(L"Discord recusou a autorização. Tente reconectar.");
      return;
    }
    client->Connect();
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
        fail(L"OAuth2 Discord recusado (invalid_scope). Ative o Discord Social SDK neste app no Developer Portal (Getting Started → Enable Social SDK).");
      } else if (!detail.empty()) {
        fail(L"OAuth2 Discord recusado (" + utf8(detail) + L"). Ative Public Client e http://127.0.0.1/callback no portal do app.");
      } else {
        fail(L"Autorização Discord cancelada ou bloqueada. Verifique Public Client e redirect http://127.0.0.1/callback no portal.");
      }
      return;
    }
    client->GetToken(appId, code, verifier.Verifier(), redirect, [current](auto exchangeResult, auto access, auto refreshValue, auto, auto, auto) {
      if (!client || current != generation) return;
      if (!exchangeResult.Successful() || access.empty() || refreshValue.empty()) {
        const auto detail = exchangeResult.Error();
        if (!detail.empty()) {
          fail(L"OAuth2 Discord falhou (" + utf8(detail) + L"). Verifique Public Client e http://127.0.0.1/callback.");
        } else {
          fail(L"OAuth2 Discord falhou. Verifique Public Client e redirect http://127.0.0.1/callback.");
        }
        return;
      }
      tokenRevoked = false;
      accessToken = utf8(access);
      refreshToken = utf8(refreshValue);
      connectToken(access, current);
    });
  });
}
} // namespace

extern "C" __declspec(dllexport) void __cdecl heard_discord_start(const wchar_t* applicationId, const wchar_t* savedToken, bool interactive) {
  if (active) return;
  if (!ensureSdkLoaded()) {
    fail(L"Biblioteca discord_partner_sdk.dll não encontrada.");
    return;
  }
  try {
    appId = std::stoull(narrow(applicationId ? applicationId : L""));
  } catch (...) {
    fail(L"Application ID Discord inválido.");
    return;
  }
  if (appId < 10000000000000000ULL || appId > 9999999999999999999ULL) {
    fail(L"Application ID Discord inválido.");
    return;
  }
  pendingError.clear();
  ready = false;
  refreshing = false;
  retriedClose = false;
  tokenRevoked = false;
  interactiveAuth = interactive;
  active = true;
  refreshToken = savedToken ? savedToken : L"";
  committedToken = refreshToken;
  accessToken.clear();
  client = std::make_unique<discordpp::Client>();
  client->SetApplicationId(appId);
  const auto current = ++generation;
  client->SetStatusChangedCallback([current](auto status, auto error, int32_t) {
    if (!client || current != generation) return;
    ready = status == discordpp::Client::Status::Ready;
    if (ready) {
      retriedClose = false;
      userProfile.clear();
      if (auto me = client->GetCurrentUserV2()) {
        const auto disp = clean(utf8(me->DisplayName()), 80);
        const auto uname = clean(utf8(me->Username()), 64);
        const auto avatar = utf8(me->AvatarUrl(
            discordpp::UserHandle::AvatarType::Png,
            discordpp::UserHandle::AvatarType::Png));
        userProfile = disp + L"\n" + uname + L"\n" + avatar;
      }
      publish();
    } else if (error == discordpp::Client::Error::UnexpectedClose) {
      if (!refreshing && !refreshToken.empty() && !retriedClose) {
        retriedClose = true;
        refresh(current);
      } else {
        fail(L"Conexão Discord encerrada. Clique em Reconectar.");
      }
    } else if (error == discordpp::Client::Error::ConnectionFailed ||
               error == discordpp::Client::Error::ConnectionCanceled) {
      fail(L"Não foi possível conectar ao Discord. Verifique sua conexão.");
    }
  });
  client->SetTokenExpirationCallback([current] { refresh(current); });
  if (!refreshToken.empty()) {
    refresh(current);
  } else if (interactive) {
    authorize(current);
  } else {
    fail(L"Autorize o Discord em Ajustes para exibir sua presença.");
  }
}

extern "C" __declspec(dllexport) void __cdecl heard_discord_stop() {
  ++generation;
  active = false;
  ready = false;
  refreshing = false;
  interactiveAuth = false;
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
    client->ClearRichPresence();
    client->Disconnect();
    client.reset();
  }
}

extern "C" __declspec(dllexport) void __cdecl heard_discord_set_activity(const wchar_t* song, const wchar_t* by, const wchar_t* record, const wchar_t* image, int64_t start, int64_t end) {
  title = clean(song ? song : L"", 128);
  artist = clean(by ? by : L"", 128);
  album = clean(record ? record : L"", 128);
  cover = image ? image : L"";
  if (cover.rfind(L"https://", 0) != 0 || cover.size() > 2048) cover.clear();
  started = start;
  ends = end;
  publish();
}

extern "C" __declspec(dllexport) const wchar_t* __cdecl heard_discord_refresh_token() {
  if (!refreshToken.empty() && refreshToken != committedToken) committedToken = refreshToken;
  return committedToken.c_str();
}

extern "C" __declspec(dllexport) bool __cdecl heard_discord_token_revoked() {
  return tokenRevoked;
}

extern "C" __declspec(dllexport) const wchar_t* __cdecl heard_discord_error() {
  return pendingError.c_str();
}

extern "C" __declspec(dllexport) bool __cdecl heard_discord_ready() {
  return ready;
}

extern "C" __declspec(dllexport) const wchar_t* __cdecl heard_discord_user() {
  return userProfile.c_str();
}

extern "C" __declspec(dllexport) void __cdecl heard_discord_poll() {
  if (client) discordpp::RunCallbacks();
}
