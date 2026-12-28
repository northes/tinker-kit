cask "tinker-kit" do
  version "0.28.0"
  sha256 "eedecf7c8faf9824f4fd6a4470de0bb65596daeefc36703a50e19aa159cf3f47"

  url "https://github.com/northes/tinker-kit/releases/download/v#{version}/TinkerKit-#{version}-darwin-universal.dmg"
  name "TinkerKit"
  desc "Desktop developer toolbox"
  homepage "https://github.com/northes/tinker-kit"

  auto_updates true
  depends_on macos: ">= :monterey"

  app "TinkerKit.app"
end
