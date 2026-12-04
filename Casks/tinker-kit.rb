cask "tinker-kit" do
  version "0.27.0"
  sha256 "c7ae8b05248c6726a06b90a8f5e877a7aa942fc3f6ffe586fdb7f496a1bf01b7"

  url "https://github.com/northes/tinker-kit/releases/download/v#{version}/TinkerKit-#{version}-darwin-universal.dmg"
  name "TinkerKit"
  desc "Desktop developer toolbox"
  homepage "https://github.com/northes/tinker-kit"

  auto_updates true
  depends_on macos: ">= :monterey"

  app "TinkerKit.app"
end
