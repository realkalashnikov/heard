// One process per authenticated browser session. The supervisor exchanges OAuth
// tokens; this process only receives access tokens over its private stdin pipe.
#include <chrono>
#include <deque>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>
#include <vector>
#define DISCORDPP_IMPLEMENTATION
#include "../../packages/discord/native/activity.h"

using namespace std::chrono_literals;
using Client = discordpp::Client;

int main(int argc, char** argv) {
  if (argc != 2) return 2;
  Client client;
  if (std::string(argv[1]) == "--check") {
    std::cout << Client::GetDefaultPresenceScopes() << std::endl;
    return 0;
  }
  client.SetApplicationId(std::stoull(argv[1]));
  bool ready = false, connectedOnce = false, stop = false;
  uint64_t revision = 0;
  auto emit = [](const std::string& event) { std::cout << event << std::endl; };
  client.SetStatusChangedCallback([&](auto status, auto, int32_t) {
    ready = status == Client::Status::Ready;
    ++revision;
    if (ready) {
      std::string name, username;
      if (auto me = client.GetCurrentUserV2()) {
        name = heard::clean(me->DisplayName(), 128);
        username = heard::clean(me->Username(), 128);
      }
      emit("ready\t" + name + "\t" + username);
    } else if (connectedOnce && status == Client::Status::Disconnected) {
      emit("closed");
    } else {
      emit("connecting");
    }
  });
  client.SetTokenExpirationCallback([&] { emit("refresh"); });

  std::mutex mutex;
  std::deque<std::string> input;
  std::thread reader([&] {
    std::string line;
    while (std::getline(std::cin, line)) {
      std::lock_guard lock(mutex);
      if (line == "stop" || line.size() > 16384 || input.size() > 32) break;
      input.push_back(std::move(line));
    }
    std::lock_guard lock(mutex);
    input.emplace_back("stop");
  });
  while (!stop) {
    std::deque<std::string> commands;
    { std::lock_guard lock(mutex); commands.swap(input); }
    for (const auto& line : commands) {
      if (line == "stop") { stop = true; break; }
      std::vector<std::string> fields;
      std::istringstream stream(line);
      for (std::string item; std::getline(stream, item, '\t');) fields.push_back(std::move(item));
      if (fields.size() == 2 && fields[0] == "token") {
        client.UpdateToken(discordpp::AuthorizationTokenType::Bearer, fields[1], [&](auto result) {
          if (!result.Successful()) { emit("token-error"); return; }
          if (client.GetStatus() == Client::Status::Disconnected) {
            connectedOnce = true;
            client.Connect();
          }
        });
      } else if (ready && fields.size() == 2 && fields[0] == "clear") {
        ++revision;
        client.ClearRichPresence();
        emit("idle\t" + fields[1]);
      } else if (ready && fields.size() == 8 && fields[0] == "activity") {
        const auto current = ++revision;
        auto activity = heard::listening(fields[2], fields[3], fields[4], fields[5], std::stoll(fields[6]), std::stoll(fields[7]));
        auto acknowledge = [&, current, id = fields[1]](auto result) {
          if (ready && revision == current) emit((result.Successful() ? "accepted\t" : "rejected\t") + id);
        };
        client.UpdateRichPresence(activity, [&, current, activity, cover = !fields[5].empty(), acknowledge](auto result) mutable {
          if (!ready || revision != current) return;
          if (!result.Successful() && cover && heard::unresolvedAsset(result)) {
            activity.SetAssets(std::nullopt);
            client.UpdateRichPresence(std::move(activity), acknowledge);
          } else acknowledge(result);
        });
      }
    }
    discordpp::RunCallbacks();
    if (!stop) std::this_thread::sleep_for(30ms);
  }
  reader.join();
  ++revision;
  if (ready) client.ClearRichPresence();
  client.Disconnect();
  const auto until = std::chrono::steady_clock::now() + 1s;
  while (client.GetStatus() != Client::Status::Disconnected && std::chrono::steady_clock::now() < until) {
    discordpp::RunCallbacks();
    std::this_thread::sleep_for(20ms);
  }
  return 0;
}
