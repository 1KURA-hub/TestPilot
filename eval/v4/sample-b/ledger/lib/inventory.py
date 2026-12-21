class Inventory:
    def __init__(self, session, origin):
        self.session = session
        self.origin = origin

    def lookup(self, material):
        return self.session.get(f"{self.origin}/{material}.json", timeout=2)
